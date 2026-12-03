const { DataTypes } = require("sequelize");
const {
  OFFLINE_PAYMENT_MODE,
  PAYMENT_METHOD,
  PAYMENT_STATUS,
} = require("../constants/payment.constants");

module.exports = (sequelize) => {
  const Payment = sequelize.define(
    "Payment",
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      uuid: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        allowNull: false,
      },
      teamId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: "teams", key: "id" },
        onDelete: "RESTRICT",
        onUpdate: "NO ACTION",
      },
      tournamentId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: "tournaments", key: "id" },
        onDelete: "RESTRICT",
        onUpdate: "NO ACTION",
      },
      method: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: false,
        validate: { isIn: [Object.values(PAYMENT_METHOD)] },
      },
      status: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: false,
        validate: { isIn: [Object.values(PAYMENT_STATUS)] },
      },
      offlineMode: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: true,
        validate: { isIn: [Object.values(OFFLINE_PAYMENT_MODE)] },
      },
      reference: { type: DataTypes.STRING(100), allowNull: true },
      entryFee: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
      convenienceFee: { type: DataTypes.DECIMAL(10, 2), allowNull: false, defaultValue: 0 },
      amount: { type: DataTypes.DECIMAL(10, 2), allowNull: false },
      currency: { type: DataTypes.CHAR(3), allowNull: false, defaultValue: "INR" },
      gatewayOrderId: { type: DataTypes.STRING(40), allowNull: true },
      gatewayPaymentId: { type: DataTypes.STRING(40), allowNull: true },
      failureReason: { type: DataTypes.STRING(255), allowNull: true },
      receiptNumber: { type: DataTypes.STRING(20), allowNull: true },
      paidByUserId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: true,
        references: { model: "users", key: "id" },
        onDelete: "SET NULL",
        onUpdate: "NO ACTION",
      },
      recordedByUserId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: true,
        references: { model: "users", key: "id" },
        onDelete: "SET NULL",
        onUpdate: "NO ACTION",
      },
      paidAt: { type: DataTypes.DATE, allowNull: true },
    },
    {
      tableName: "payments",
      // Named like the database (sync adds an index only when no index has its name)
      indexes: [
        { name: "fk_payments_paid_by_user_id", fields: ["paid_by_user_id"] },
        { name: "fk_payments_recorded_by_user_id", fields: ["recorded_by_user_id"] },
        { name: "idx_payments_team_status", fields: ["team_id", "status"] },
        { name: "idx_payments_tournament_status", fields: ["tournament_id", "status"] },
        { name: "uq_payments_gateway_order_id", unique: true, fields: ["gateway_order_id"] },
        { name: "uq_payments_gateway_payment_id", unique: true, fields: ["gateway_payment_id"] },
        { name: "uq_payments_receipt_number", unique: true, fields: ["receipt_number"] },
        { name: "uq_payments_uuid", unique: true, fields: ["uuid"] },
      ],
    },
  );

  Payment.associate = (models) => {
    Payment.belongsTo(models.Team, { foreignKey: "teamId", as: "team" });
    Payment.belongsTo(models.Tournament, { foreignKey: "tournamentId", as: "tournament" });
    Payment.belongsTo(models.User, { foreignKey: "paidByUserId", as: "paidBy" });
    Payment.belongsTo(models.User, { foreignKey: "recordedByUserId", as: "recordedBy" });
  };

  return Payment;
};
