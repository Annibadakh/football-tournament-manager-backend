const { ACCOUNT_STATUS } = require("../constants/user.constants");

// isVerified tells the UI whether a public profile exists
const presentPerson = (user) =>
  user && {
    id: user.uuid,
    fullName: user.fullName,
    isVerified: user.accountStatus === ACCOUNT_STATUS.VERIFIED,
  };

module.exports = { presentPerson };
