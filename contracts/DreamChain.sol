// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/security/ReentrancyGuard.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

/**
 * @title DreamChain Vault
 * @dev Безпечний Vault контракт для USDC донатів на мрії.
 * Архітектура: всі донати йдуть в контракт, withdraw доступний тільки коли goal досягнуто
 */
contract DreamChain is ReentrancyGuard, Ownable {
    using SafeERC20 for IERC20;

    // ==================== CONSTANTS ====================
    IERC20 public immutable usdc;
    uint256 public constant PLATFORM_FEE_PERCENTAGE = 19; // 19% комісія платформи

    // ==================== STRUCTURES ====================
    struct Dream {
        uint256 id;
        address owner;
        string title;
        string description;
        uint256 goal;
        uint256 raised;
        uint256 createdAt;
        bool fulfilled;
        bool withdrawn;
    }

    struct DonationRecord {
        address donor;
        uint256 amount;
        uint256 timestamp;
    }

    // ==================== STATE VARIABLES ====================
    mapping(uint256 => Dream) public dreams;
    mapping(uint256 => DonationRecord[]) public dreamDonations;
    mapping(address => uint256[]) public userDreams;
    mapping(address => uint256) public userTotalDonated;
    mapping(uint256 => bool) public dreamExists;

    uint256 public maxDreamId;
    uint256 public platformFeeAccumulated;

    // ==================== EVENTS ====================
    event DreamCreated(
        uint256 indexed dreamId,
        address indexed owner,
        string title,
        uint256 goal
    );

    event DonationMade(
        uint256 indexed dreamId,
        address indexed donor,
        uint256 amount
    );

    event DreamFulfilled(uint256 indexed dreamId, uint256 totalRaised);

    event WithdrawalCompleted(
        uint256 indexed dreamId,
        address indexed owner,
        uint256 amount
    );

    event PlatformFeeWithdrawn(uint256 amount);

    // ==================== CONSTRUCTOR ====================
    constructor(address _usdcAddress) {
        require(_usdcAddress != address(0), "Invalid USDC address");
        usdc = IERC20(_usdcAddress);
        maxDreamId = 0;
    }

    // ==================== DREAM MANAGEMENT ====================
    /**
     * @dev Створити нову мрію з заданим ID (синхронізація з базою даних)
     * @param _dreamId ID мрії з бази даних
     * @param _title Назва мрії
     * @param _description Опис мрії
     * @param _goal Ціль збору в USDC (6 decimals)
     */
    function createDream(
        uint256 _dreamId,
        string memory _title,
        string memory _description,
        uint256 _goal
    ) external returns (uint256) {
        require(bytes(_title).length > 0, "Title cannot be empty");
        require(_goal > 0, "Goal must be greater than 0");
        require(!dreamExists[_dreamId], "Dream with this ID already exists");

        dreams[_dreamId] = Dream({
            id: _dreamId,
            owner: msg.sender,
            title: _title,
            description: _description,
            goal: _goal,
            raised: 0,
            createdAt: block.timestamp,
            fulfilled: false,
            withdrawn: false
        });

        dreamExists[_dreamId] = true;
        userDreams[msg.sender].push(_dreamId);
        
        // Update max dream ID tracker
        if (_dreamId > maxDreamId) {
            maxDreamId = _dreamId;
        }

        emit DreamCreated(_dreamId, msg.sender, _title, _goal);
        return _dreamId;
    }

    // ==================== DONATIONS ====================
    /**
     * @dev Пожертвувати USDT на мрію
     * @param _dreamId ID мрії
     * @param _amount Сума в USDT (з урахуванням decimals)
     */
    function donate(uint256 _dreamId, uint256 _amount)
        external
        nonReentrant
    {
        require(dreamExists[_dreamId], "Dream does not exist");
        require(_amount > 0, "Donation amount must be greater than 0");

        Dream storage dream = dreams[_dreamId];
        require(!dream.withdrawn, "Dream already withdrawn");

        // Перевір дозвіл і трансфер USDC
        usdc.safeTransferFrom(msg.sender, address(this), _amount);

        // Записати донат
        dreamDonations[_dreamId].push(
            DonationRecord({
                donor: msg.sender,
                amount: _amount,
                timestamp: block.timestamp
            })
        );

        dream.raised += _amount;
        userTotalDonated[msg.sender] += _amount;

        emit DonationMade(_dreamId, msg.sender, _amount);

        // Перевір чи досягнута ціль
        if (dream.raised >= dream.goal && !dream.fulfilled) {
            dream.fulfilled = true;
            emit DreamFulfilled(_dreamId, dream.raised);
        }
    }

    // ==================== WITHDRAWALS ====================
    /**
     * @dev Withdraw кошти після досягнення цілі
     * Доступно тільки власникові мрії
     * @param _dreamId ID мрії
     */
    function withdraw(uint256 _dreamId) external nonReentrant {
        require(dreamExists[_dreamId], "Dream does not exist");

        Dream storage dream = dreams[_dreamId];

        require(dream.owner == msg.sender, "Only dream owner can withdraw");
        require(dream.raised >= dream.goal, "Goal not yet reached");
        require(!dream.withdrawn, "Already withdrawn");

        dream.withdrawn = true;

        // Розраховуємо суми
        uint256 fee = (dream.raised * PLATFORM_FEE_PERCENTAGE) / 100;
        uint256 amountToTransfer = dream.raised - fee;

        platformFeeAccumulated += fee;

        // Трансфер USDC
        usdc.safeTransfer(dream.owner, amountToTransfer);

        emit WithdrawalCompleted(_dreamId, dream.owner, amountToTransfer);
    }

    // ==================== PLATFORM MANAGEMENT ====================
    /**
     * @dev Вивести накопичену комісію платформи (тільки власник)
     */
    function withdrawPlatformFee() external onlyOwner nonReentrant {
        require(platformFeeAccumulated > 0, "No fees to withdraw");

        uint256 amount = platformFeeAccumulated;
        platformFeeAccumulated = 0;

        usdc.safeTransfer(owner(), amount);

        emit PlatformFeeWithdrawn(amount);
    }

    // ==================== GETTERS ====================
    /**
     * @dev Отримати інформацію про мрію
     */
    function getDream(uint256 _dreamId)
        external
        view
        returns (Dream memory)
    {
        require(dreamExists[_dreamId], "Dream does not exist");
        return dreams[_dreamId];
    }

    /**
     * @dev Отримати всі донати на мрію
     */
    function getDreamDonations(uint256 _dreamId)
        external
        view
        returns (DonationRecord[] memory)
    {
        require(dreamExists[_dreamId], "Dream does not exist");
        return dreamDonations[_dreamId];
    }

    /**
     * @dev Отримати кількість донатів на мрію
     */
    function getDonationCount(uint256 _dreamId)
        external
        view
        returns (uint256)
    {
        require(dreamExists[_dreamId], "Dream does not exist");
        return dreamDonations[_dreamId].length;
    }

    /**
     * @dev Отримати всі мрії користувача
     */
    function getUserDreams(address _user)
        external
        view
        returns (uint256[] memory)
    {
        return userDreams[_user];
    }

    /**
     * @dev Отримати постійний баланс контракту
     */
    function getContractBalance() external view returns (uint256) {
        return usdc.balanceOf(address(this));
    }

    /**
     * @dev Отримати загальну суму пожертвувань користувача
     */
    function getUserTotalDonated(address _user)
        external
        view
        returns (uint256)
    {
        return userTotalDonated[_user];
    }
}
