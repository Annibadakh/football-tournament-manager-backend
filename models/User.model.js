const { DataTypes } = require("sequelize");
const { ACCOUNT_ROLE, ACCOUNT_STATUS, GENDER } = require("../constants/user.constants");

module.exports = (sequelize) => {
  const User = sequelize.define(
    "User",
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      uuid: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        allowNull: false,
      },
      fullName: { type: DataTypes.STRING(100), allowNull: false },
      email: { type: DataTypes.STRING(255), allowNull: false },
      phone: { type: DataTypes.CHAR(10), allowNull: true },
      passwordHash: { type: DataTypes.STRING(255), allowNull: true },
      accountRole: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: false,
        validate: { isIn: [Object.values(ACCOUNT_ROLE)] },
      },
      accountStatus: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: false,
        validate: { isIn: [Object.values(ACCOUNT_STATUS)] },
      },
      emailVerifiedAt: { type: DataTypes.DATE, allowNull: true },
      dateOfBirth: { type: DataTypes.DATEONLY, allowNull: true },
      gender: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: true,
        validate: { isIn: [Object.values(GENDER)] },
      },
      cityPlaceId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: true,
        references: { model: "places", key: "id" },
        onDelete: "SET NULL",
        onUpdate: "NO ACTION",
      },
      bio: { type: DataTypes.STRING(500), allowNull: true },
      photoKey: { type: DataTypes.STRING(255), allowNull: true },
      lastLoginAt: { type: DataTypes.DATE, allowNull: true },
      // Consent (DPDP Act): which version of the privacy policy + terms was accepted, and when
      termsAcceptedAt: { type: DataTypes.DATE, allowNull: true },
      termsVersion: { type: DataTypes.TINYINT.UNSIGNED, allowNull: true },
      // Per-account lockout after repeated failed passwords
      failedLoginCount: { type: DataTypes.TINYINT.UNSIGNED, allowNull: false, defaultValue: 0 },
      failedLoginFirstAt: { type: DataTypes.DATE, allowNull: true },
      lockedUntil: { type: DataTypes.DATE, allowNull: true },
      // Set when an approved deletion request removed the personal data
      anonymizedAt: { type: DataTypes.DATE, allowNull: true },
      emailMatchUpdates: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      emailTeamUpdates: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      emailAwardUpdates: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
      createdBy: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
      updatedBy: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
    },
    {
      tableName: "users",
      // Named like the database (sync adds an index only when no index has its name)
      indexes: [
        { name: "fk_users_city_place_id", fields: ["city_place_id"] },
        {
          name: "idx_users_account_role_account_status",
          fields: ["account_role", "account_status"],
        },
        { name: "idx_users_full_name", fields: ["full_name"] },
        { name: "uq_users_email", unique: true, fields: ["email"] },
        { name: "uq_users_phone", unique: true, fields: ["phone"] },
        { name: "uq_users_uuid", unique: true, fields: ["uuid"] },
      ],
      paranoid: true,
      // Password hashes are never loaded unless a query asks for the withPassword scope
      defaultScope: { attributes: { exclude: ["passwordHash"] } },
      scopes: { withPassword: { attributes: { include: ["passwordHash"] } } },
    },
  );

  User.associate = (models) => {
    User.belongsTo(models.Place, { foreignKey: "cityPlaceId", as: "city" });
    User.hasMany(models.UserPosition, { foreignKey: "userId", as: "userPositions" });
    User.belongsToMany(models.Position, {
      // The model already has the named unique index; don't let Sequelize add a second one
      through: { model: models.UserPosition, unique: false },
      foreignKey: "userId",
      otherKey: "positionId",
      as: "positions",
    });
  };

  return User;
};
