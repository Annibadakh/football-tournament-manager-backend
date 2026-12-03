const { DataTypes } = require("sequelize");
const {
  LOCKING_STAFF_STATUSES,
  STAFF_ROLE,
  STAFF_STATUS,
  activeLockFor,
} = require("../constants/team.constants");

module.exports = (sequelize) => {
  const TournamentStaff = sequelize.define(
    "TournamentStaff",
    {
      id: { type: DataTypes.INTEGER.UNSIGNED, autoIncrement: true, primaryKey: true },
      uuid: {
        type: DataTypes.UUID,
        defaultValue: DataTypes.UUIDV4,
        allowNull: false,
      },
      tournamentId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: "tournaments", key: "id" },
        onDelete: "CASCADE",
        onUpdate: "NO ACTION",
      },
      userId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: "users", key: "id" },
        onDelete: "RESTRICT",
        onUpdate: "NO ACTION",
      },
      staffRole: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: false,
        validate: { isIn: [Object.values(STAFF_ROLE)] },
      },
      status: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: false,
        validate: { isIn: [Object.values(STAFF_STATUS)] },
      },
      activeLock: { type: DataTypes.TINYINT.UNSIGNED, allowNull: true },
      invitedBy: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
      joinedAt: { type: DataTypes.DATE, allowNull: true },
    },
    {
      tableName: "tournament_staff",
      // Named like the database (sync adds an index only when no index has its name)
      indexes: [
        { name: "idx_tournament_staff_user_id_status", fields: ["user_id", "status"] },
        {
          name: "uq_tournament_staff_tournament_id_user_id_staff_role_active_lock",
          unique: true,
          fields: ["tournament_id", "user_id", "staff_role", "active_lock"],
        },
        { name: "uq_tournament_staff_uuid", unique: true, fields: ["uuid"] },
      ],
      hooks: {
        beforeSave: (staff) => {
          staff.activeLock = activeLockFor(staff.status, LOCKING_STAFF_STATUSES);
        },
      },
    },
  );

  TournamentStaff.associate = (models) => {
    TournamentStaff.belongsTo(models.User, { foreignKey: "userId", as: "user" });
    TournamentStaff.belongsTo(models.Tournament, { foreignKey: "tournamentId", as: "tournament" });
  };

  return TournamentStaff;
};
