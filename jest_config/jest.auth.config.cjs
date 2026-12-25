process.env.NODE_ENV = "test";
// The mock Steam user (76561198025644194) is deliberately absent from every list.
process.env.NODE_CONFIG = JSON.stringify({
  allowlist: { steam_ids: "76561198000000001" },
  admins: { steam_ids: "" },
  super_admins: { steam_ids: "" }
});
module.exports = {
  preset: 'ts-jest/presets/js-with-ts-esm',
  resolver: "jest-ts-webcompat-resolver",
  clearMocks: true,
  globalTeardown: "./test-teardown-globals.cjs",
  testEnvironment: "node",
  roots: [
    "../__test__"
  ],
  testMatch: [
    "**/@(auth.)+(spec|test).[tj]s?(x)"
  ],
  verbose: false,
};
