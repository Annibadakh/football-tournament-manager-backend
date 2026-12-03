const { DataTypes } = require("sequelize");
const {
  LOCKING_MEMBER_STATUSES,
  MEMBER_STATUS,
  activeLockFor,
} = require("../constants/team.constants");

module.exports = (sequelize) => {
  const TeamMember = sequelize.define(
    "TeamMember",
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
        onDelete: "CASCADE",
        onUpdate: "NO ACTION",
      },
      tournamentId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: "tournaments", key: "id" },
        onDelete: "RESTRICT",
        onUpdate: "NO ACTION",
      },
      userId: {
        type: DataTypes.INTEGER.UNSIGNED,
        allowNull: false,
        references: { model: "users", key: "id" },
        onDelete: "RESTRICT",
        onUpdate: "NO ACTION",
      },
      positionId: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: false,
        references: { model: "positions", key: "id" },
        onDelete: "RESTRICT",
        onUpdate: "NO ACTION",
      },
      jerseyNumber: { type: DataTypes.TINYINT.UNSIGNED, allowNull: false },
      isCaptain: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
      status: {
        type: DataTypes.TINYINT.UNSIGNED,
        allowNull: false,
        validate: { isIn: [Object.values(MEMBER_STATUS)] },
      },
      activeLock: { type: DataTypes.TINYINT.UNSIGNED, allowNull: true },
      invitedBy: { type: DataTypes.INTEGER.UNSIGNED, allowNull: true },
      joinedAt: { type: DataTypes.DATE, allowNull: true },
    },
    {
      tableName: "team_members",
      // Named like the database (sync adds an index only when no index has its name)
      indexes: [
        { name: "fk_team_members_position_id", fields: ["position_id"] },
        { name: "idx_team_members_user_id_status", fields: ["user_id", "status"] },
        {
          name: "uq_team_members_team_id_jersey_number_active_lock",
          unique: true,
          fields: ["team_id", "jersey_number", "active_lock"],
        },
        {
          name: "uq_team_members_tournament_id_user_id_active_lock",
          unique: true,
          fields: ["tournament_id", "user_id", "active_lock"],
        },
        { name: "uq_team_members_uuid", unique: true, fields: ["uuid"] },
      ],
      // activeLock is derived from status so the DB unique indexes always match the business rule
      hooks: {
        beforeSave: (member) => {
          member.activeLock = activeLockFor(member.status, LOCKING_MEMBER_STATUSES);
        },
      },
    },
  );

  TeamMember.associate = (models) => {
    TeamMember.belongsTo(models.Team, { foreignKey: "teamId", as: "team" });
    TeamMember.belongsTo(models.User, { foreignKey: "userId", as: "user" });
    TeamMember.belongsTo(models.Position, { foreignKey: "positionId", as: "position" });
  };

  return TeamMember;
};
