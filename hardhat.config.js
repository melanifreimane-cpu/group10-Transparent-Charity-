require("@nomicfoundation/hardhat-toolbox");
const { subtask } = require("hardhat/config");
const { TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD } = require("hardhat/builtin-tasks/task-names");

// Optional: compile with the solc-js npm package (useful when the official
// compiler download is blocked). Run with:  SOLCJS=1 npx hardhat test
if (process.env.SOLCJS) {
  subtask(TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD, async () => {
    const v = require("solc/package.json").version;
    return {
      compilerPath: require.resolve("solc/soljson.js"),
      isSolcJs: true,
      version: v,
      longVersion: v,
    };
  });
}

module.exports = {
  solidity: {
    version: "0.8.26",
    settings: { optimizer: { enabled: true, runs: 200 }, viaIR: true },
  },
};
