// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface IERC20 {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function balanceOf(address account) external view returns (uint256);
}

/// @title Whizz on QIE: send money like a snap.
/// @notice Attach QIE or a stablecoin to a photo. The friend opens it before it
///         expires and gets the money; if they never open it, the sender takes
///         it back. Also: group "rain" drops, emoji tips, friends and chat.
/// @dev token == address(0) means native QIE; anything else is an ERC-20.
///      Built for QIE mainnet (Shanghai EVM: no transient storage, so the
///      re-entrancy lock uses a normal storage slot).
contract Whizz {
    // ─────────────────────────── Limits ───────────────────────────
    uint64 public constant MIN_DURATION = 30 seconds;
    uint64 public constant MAX_DURATION = 7 days;
    uint256 public constant MAX_IMAGE_BYTES = 8192;
    uint256 public constant MAX_CAPTION_BYTES = 140;
    uint256 public constant MAX_MESSAGE_BYTES = 2048;
    uint256 public constant MIN_NAME_LENGTH = 3;
    uint256 public constant MAX_NAME_LENGTH = 20;
    uint256 public constant MAX_FRIENDS = 500;
    uint32 public constant MAX_DROPS = 500;

    // ─────────────────────────── Errors ───────────────────────────
    error InvalidName();
    error NameTaken();
    error NoName();
    error BadEncryptionKey();
    error InvalidRecipient();
    error Blocked();
    error FriendsOnly();
    error InvalidDuration();
    error TooLarge();
    error BadAmount();
    error UnknownSnap();
    error NotRecipient();
    error NotSender();
    error Expired();
    error NotExpired();
    error AlreadySettled();
    error InvalidReaction();
    error UnknownRain();
    error RainOver();
    error AlreadyCaught();
    error RainStillOpen();
    error AlreadyFriends();
    error NotFriends();
    error TooManyFriends();
    error TransferFailed();
    error Reentrancy();

    // ─────────────────────────── Data ───────────────────────────
    struct Snap {
        address from;
        uint64 expiresAt;
        bool settled; // opened by the recipient, or reclaimed by the sender
        address to;
        uint64 sentBlock; // where the SnapSent log (with the photo) is: RPCs cap log ranges
        address token;
        uint256 amount;
    }

    struct Rain {
        address from;
        uint64 expiresAt;
        uint32 drops;
        uint32 caught;
        bool ended;
        uint48 startBlock; // where the RainStarted log (with the caption) is
        address token;
        uint256 perDrop;
    }

    mapping(address => string) public nameOf;
    mapping(bytes32 => address) public ownerOfName;
    mapping(address => bytes) public encryptionKey;

    uint256 public snapCount;
    mapping(uint256 => Snap) public snaps;
    mapping(address => uint256[]) private _inbox;
    mapping(address => uint256[]) private _outbox;

    uint256 public rainCount;
    mapping(uint256 => Rain) public rains;
    mapping(uint256 => mapping(address => bool)) public caughtDrop;

    mapping(address => address[]) private _friends;
    mapping(address => mapping(address => uint256)) private _friendSlot; // index + 1, 0 = not a friend
    mapping(address => bool) public friendsOnly;
    mapping(address => mapping(address => bool)) public blocked; // blocked[user][other]

    /// @dev Blocks that hold a chat's MessageSent logs, so the app can fetch a
    ///      whole conversation even though RPCs cap getLogs at 10,000 blocks.
    mapping(bytes32 => uint64[]) private _chatBlocks;
    mapping(address => address[]) private _partners;

    uint256 private _lock = 1;

    // ─────────────────────────── Events ───────────────────────────
    event NameSet(address indexed user, string name);
    event EncryptionKeySet(address indexed user);
    /// @dev The photo is stored only in this event (not in storage): far cheaper.
    event SnapSent(
        uint256 indexed id,
        address indexed from,
        address indexed to,
        address token,
        uint256 amount,
        uint64 expiresAt,
        string caption,
        bytes image
    );
    event SnapOpened(uint256 indexed id, address indexed to, address token, uint256 amount);
    event SnapReclaimed(uint256 indexed id, address indexed from, address token, uint256 amount);
    event Reacted(uint256 indexed snapId, address indexed from, address indexed to, uint8 emoji, uint256 tip);
    event RainStarted(
        uint256 indexed id, address indexed from, address token, uint256 perDrop, uint32 drops, uint64 expiresAt, string caption
    );
    event DropCaught(uint256 indexed id, address indexed catcher, uint256 amount, uint32 caught);
    event RainEnded(uint256 indexed id, address indexed from, uint256 refunded);
    event FriendAdded(address indexed user, address indexed friend);
    event FriendRemoved(address indexed user, address indexed friend);
    event FriendsOnlySet(address indexed user, bool enabled);
    event BlockSet(address indexed user, address indexed other, bool isBlocked);
    /// @dev `data` is end-to-end encrypted by the app; the contract never reads it.
    event MessageSent(bytes32 indexed chatId, address indexed from, address indexed to, bytes data);

    modifier nonReentrant() {
        if (_lock != 1) revert Reentrancy();
        _lock = 2;
        _;
        _lock = 1;
    }

    // ─────────────────────────── Profile ───────────────────────────

    /// @notice Sign up in one transaction: username + the key friends encrypt to.
    function register(string calldata name, bytes calldata pubKey) external {
        _setName(name);
        _setEncryptionKey(pubKey);
    }

    function setName(string calldata name) external {
        _setName(name);
    }

    /// @notice 64-byte uncompressed secp256k1 public key (no 0x04 prefix).
    ///         It must belong to msg.sender, so nobody can plant a fake key.
    function setEncryptionKey(bytes calldata pubKey) external {
        _setEncryptionKey(pubKey);
    }

    function _setName(string calldata name) private {
        bytes memory b = bytes(name);
        if (b.length < MIN_NAME_LENGTH || b.length > MAX_NAME_LENGTH) revert InvalidName();
        for (uint256 i; i < b.length; ++i) {
            bytes1 c = b[i];
            if (!((c >= 0x61 && c <= 0x7a) || (c >= 0x30 && c <= 0x39) || c == 0x5f)) revert InvalidName(); // a-z 0-9 _
        }
        bytes32 key = keccak256(b);
        address owner = ownerOfName[key];
        if (owner != address(0) && owner != msg.sender) revert NameTaken();

        bytes memory old = bytes(nameOf[msg.sender]);
        if (old.length != 0) delete ownerOfName[keccak256(old)];

        ownerOfName[key] = msg.sender;
        nameOf[msg.sender] = name;
        emit NameSet(msg.sender, name);
    }

    function _setEncryptionKey(bytes calldata pubKey) private {
        if (pubKey.length != 64 || address(uint160(uint256(keccak256(pubKey)))) != msg.sender) {
            revert BadEncryptionKey();
        }
        encryptionKey[msg.sender] = pubKey;
        emit EncryptionKeySet(msg.sender);
    }

    // ─────────────────────────── Snaps ───────────────────────────

    /// @notice Send a photo with money attached (amount may be 0 for a plain snap).
    /// @param token address(0) for native QIE (send it as msg.value), else an
    ///        ERC-20 the sender has approved to this contract.
    function sendSnap(
        address to,
        address token,
        uint256 amount,
        uint64 duration,
        string calldata caption,
        bytes calldata image
    ) external payable nonReentrant returns (uint256 id) {
        _checkCanContact(to);
        if (duration < MIN_DURATION || duration > MAX_DURATION) revert InvalidDuration();
        if (image.length > MAX_IMAGE_BYTES || bytes(caption).length > MAX_CAPTION_BYTES) revert TooLarge();

        uint256 received = _pull(token, amount);
        id = ++snapCount;
        uint64 expiresAt = uint64(block.timestamp) + duration;
        snaps[id] = Snap({
            from: msg.sender,
            expiresAt: expiresAt,
            settled: false,
            to: to,
            sentBlock: uint64(block.number),
            token: token,
            amount: received
        });
        _inbox[to].push(id);
        _outbox[msg.sender].push(id);
        emit SnapSent(id, msg.sender, to, token, received, expiresAt, caption, image);
    }

    /// @notice Recipient opens the snap before it expires and receives the money.
    function openSnap(uint256 id) external nonReentrant {
        Snap storage s = snaps[id];
        if (s.from == address(0)) revert UnknownSnap();
        if (msg.sender != s.to) revert NotRecipient();
        if (s.settled) revert AlreadySettled();
        if (block.timestamp >= s.expiresAt) revert Expired();

        s.settled = true;
        emit SnapOpened(id, msg.sender, s.token, s.amount);
        _pay(s.token, msg.sender, s.amount);
    }

    /// @notice After expiry, money in an unopened snap goes back to the sender.
    ///         Anyone may trigger it; the money only ever goes to the sender.
    function reclaimSnap(uint256 id) external nonReentrant {
        Snap storage s = snaps[id];
        if (s.from == address(0)) revert UnknownSnap();
        if (s.settled) revert AlreadySettled();
        if (block.timestamp < s.expiresAt) revert NotExpired();

        s.settled = true;
        emit SnapReclaimed(id, s.from, s.token, s.amount);
        _pay(s.token, s.from, s.amount);
    }

    /// @notice Fixed native-QIE tip for each reaction: 1 = 🔥, 2 = 😂, 3 = 🫶.
    function reactionTip(uint8 emoji) public pure returns (uint256) {
        if (emoji == 1) return 0.01 ether;
        if (emoji == 2) return 0.02 ether;
        if (emoji == 3) return 0.05 ether;
        revert InvalidReaction();
    }

    /// @notice React to a snap you are part of; the tip goes to the other person.
    function react(uint256 snapId, uint8 emoji) external payable nonReentrant {
        Snap storage s = snaps[snapId];
        if (s.from == address(0)) revert UnknownSnap();
        if (msg.value != reactionTip(emoji)) revert BadAmount();
        address other;
        if (msg.sender == s.to) other = s.from;
        else if (msg.sender == s.from) other = s.to;
        else revert NotRecipient();

        emit Reacted(snapId, msg.sender, other, emoji, msg.value);
        _pay(address(0), other, msg.value);
    }

    // ─────────────────────────── Rain ───────────────────────────

    /// @notice Split a pot into equal drops that anyone with a username can catch once.
    function startRain(address token, uint256 perDrop, uint32 drops, uint64 duration, string calldata caption)
        external
        payable
        nonReentrant
        returns (uint256 id)
    {
        if (drops == 0 || drops > MAX_DROPS || perDrop == 0) revert BadAmount();
        if (duration < MIN_DURATION || duration > MAX_DURATION) revert InvalidDuration();
        if (bytes(caption).length > MAX_CAPTION_BYTES) revert TooLarge();

        uint256 total = perDrop * drops;
        uint256 received = _pull(token, total);
        if (received != total) revert BadAmount(); // fee-on-transfer tokens can't split evenly

        id = ++rainCount;
        uint64 expiresAt = uint64(block.timestamp) + duration;
        rains[id] = Rain({
            from: msg.sender,
            expiresAt: expiresAt,
            drops: drops,
            caught: 0,
            ended: false,
            startBlock: uint48(block.number),
            token: token,
            perDrop: perDrop
        });
        emit RainStarted(id, msg.sender, token, perDrop, drops, expiresAt, caption);
    }

    function catchDrop(uint256 id) external nonReentrant {
        Rain storage r = rains[id];
        if (r.from == address(0)) revert UnknownRain();
        if (r.ended || block.timestamp >= r.expiresAt || r.caught == r.drops) revert RainOver();
        // A username costs a transaction, which slows down catching with many wallets.
        if (bytes(nameOf[msg.sender]).length == 0) revert NoName();
        if (caughtDrop[id][msg.sender]) revert AlreadyCaught();

        caughtDrop[id][msg.sender] = true;
        r.caught += 1;
        emit DropCaught(id, msg.sender, r.perDrop, r.caught);
        _pay(r.token, msg.sender, r.perDrop);
    }

    /// @notice Refund uncaught drops to the sender: after expiry (anyone),
    ///         or early by the sender.
    function endRain(uint256 id) external nonReentrant {
        Rain storage r = rains[id];
        if (r.from == address(0)) revert UnknownRain();
        if (r.ended) revert RainOver();
        if (block.timestamp < r.expiresAt && msg.sender != r.from) revert RainStillOpen();

        r.ended = true;
        uint256 refund = uint256(r.drops - r.caught) * r.perDrop;
        emit RainEnded(id, r.from, refund);
        if (refund != 0) _pay(r.token, r.from, refund);
    }

    // ─────────────────────────── Friends & safety ───────────────────────────

    function addFriend(address friend) external {
        if (friend == address(0) || friend == msg.sender) revert InvalidRecipient();
        if (bytes(nameOf[friend]).length == 0) revert NoName();
        if (blocked[friend][msg.sender]) revert Blocked();
        if (_friendSlot[msg.sender][friend] != 0) revert AlreadyFriends();
        address[] storage list = _friends[msg.sender];
        if (list.length >= MAX_FRIENDS) revert TooManyFriends();
        list.push(friend);
        _friendSlot[msg.sender][friend] = list.length;
        emit FriendAdded(msg.sender, friend);
    }

    function removeFriend(address friend) external {
        uint256 slot = _friendSlot[msg.sender][friend];
        if (slot == 0) revert NotFriends();
        address[] storage list = _friends[msg.sender];
        address last = list[list.length - 1];
        list[slot - 1] = last;
        _friendSlot[msg.sender][last] = slot;
        list.pop();
        delete _friendSlot[msg.sender][friend];
        emit FriendRemoved(msg.sender, friend);
    }

    function setFriendsOnly(bool enabled) external {
        friendsOnly[msg.sender] = enabled;
        emit FriendsOnlySet(msg.sender, enabled);
    }

    function setBlocked(address other, bool isBlocked) external {
        if (other == address(0) || other == msg.sender) revert InvalidRecipient();
        blocked[msg.sender][other] = isBlocked;
        emit BlockSet(msg.sender, other, isBlocked);
    }

    // ─────────────────────────── Chat ───────────────────────────

    function sendMessage(address to, bytes calldata data) external {
        _checkCanContact(to);
        if (data.length == 0 || data.length > MAX_MESSAGE_BYTES) revert TooLarge();
        bytes32 id = chatId(msg.sender, to);
        uint64[] storage blocks = _chatBlocks[id];
        if (blocks.length == 0) {
            _partners[msg.sender].push(to);
            _partners[to].push(msg.sender);
        }
        // Several messages in one block share one entry.
        if (blocks.length == 0 || blocks[blocks.length - 1] != block.number) blocks.push(uint64(block.number));
        emit MessageSent(id, msg.sender, to, data);
    }

    function chatBlocks(bytes32 id) external view returns (uint64[] memory) {
        return _chatBlocks[id];
    }

    /// @notice Everyone `user` has a chat with, oldest first.
    function chatPartners(address user) external view returns (address[] memory) {
        return _partners[user];
    }

    /// @notice Same id for (a, b) and (b, a), so one log filter finds the whole chat.
    function chatId(address a, address b) public pure returns (bytes32) {
        return a < b ? keccak256(abi.encodePacked(a, b)) : keccak256(abi.encodePacked(b, a));
    }

    // ─────────────────────────── Views ───────────────────────────

    function isFriend(address user, address friend) external view returns (bool) {
        return _friendSlot[user][friend] != 0;
    }

    function friendsOf(address user) external view returns (address[] memory) {
        return _friends[user];
    }

    function inboxLength(address user) external view returns (uint256) {
        return _inbox[user].length;
    }

    function outboxLength(address user) external view returns (uint256) {
        return _outbox[user].length;
    }

    /// @notice Newest-first page of snap ids received by `user`.
    function inbox(address user, uint256 offset, uint256 limit) external view returns (uint256[] memory) {
        return _pageNewestFirst(_inbox[user], offset, limit);
    }

    /// @notice Newest-first page of snap ids sent by `user`.
    function outbox(address user, uint256 offset, uint256 limit) external view returns (uint256[] memory) {
        return _pageNewestFirst(_outbox[user], offset, limit);
    }

    // ─────────────────────────── Internals ───────────────────────────

    function _checkCanContact(address to) private view {
        if (to == address(0) || to == msg.sender) revert InvalidRecipient();
        if (blocked[to][msg.sender]) revert Blocked();
        if (friendsOnly[to] && _friendSlot[to][msg.sender] == 0) revert FriendsOnly();
    }

    /// @dev Takes `amount` from msg.sender and returns what actually arrived.
    function _pull(address token, uint256 amount) private returns (uint256) {
        if (token == address(0)) {
            if (msg.value != amount) revert BadAmount();
            return amount;
        }
        if (msg.value != 0) revert BadAmount();
        if (token.code.length == 0) revert TransferFailed();
        if (amount == 0) return 0;
        uint256 before = IERC20(token).balanceOf(address(this));
        _callToken(token, abi.encodeCall(IERC20.transferFrom, (msg.sender, address(this), amount)));
        uint256 received = IERC20(token).balanceOf(address(this)) - before;
        if (received == 0) revert BadAmount();
        return received;
    }

    function _pay(address token, address to, uint256 amount) private {
        if (amount == 0) return;
        if (token == address(0)) {
            (bool ok,) = to.call{value: amount}("");
            if (!ok) revert TransferFailed();
        } else {
            _callToken(token, abi.encodeCall(IERC20.transfer, (to, amount)));
        }
    }

    /// @dev Works with tokens that return true, and with old ones that return nothing.
    function _callToken(address token, bytes memory data) private {
        if (token.code.length == 0) revert TransferFailed();
        (bool ok, bytes memory ret) = token.call(data);
        if (!ok || (ret.length != 0 && !abi.decode(ret, (bool)))) revert TransferFailed();
    }

    function _pageNewestFirst(uint256[] storage list, uint256 offset, uint256 limit)
        private
        view
        returns (uint256[] memory out)
    {
        uint256 n = list.length;
        if (offset >= n) return new uint256[](0);
        uint256 count = n - offset < limit ? n - offset : limit;
        out = new uint256[](count);
        for (uint256 i; i < count; ++i) {
            out[i] = list[n - 1 - offset - i];
        }
    }
}
