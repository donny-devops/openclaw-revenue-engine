/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>/tests'],
  testMatch: [
    '**/*.test.ts',
    '**/*.spec.ts',
  ],
  transform: {
    '^.+\\.tsx?$': ['ts-jest', {
      tsconfig: {
        strict: true,
        esModuleInterop: true,
        resolveJsonModule: true,
      },
    }],
  },
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
  },
  // V8 coverage: the babel/istanbul provider instruments through test-exclude@6,
  // which calls minimatch as a function and breaks under the repo-wide
  // minimatch 11 override ("minimatch is not a function").
  coverageProvider: 'v8',
  collectCoverageFrom: [
    'src/**/*.ts',
    '!src/**/*.d.ts',
    '!src/mcp/stdio.ts',
    '!src/server.ts',
  ],
  coverageThreshold: {
    global: {
      branches: 70,
      functions: 80,
      lines: 80,
      statements: 80,
    },
  },
  coverageReporters: ['text', 'lcov', 'html'],
  // Clear mock state between tests automatically
  clearMocks: true,
  restoreMocks: true,
  // Show each test name in verbose output
  verbose: true,
  // Reasonable timeout for integration / perf tests
  testTimeout: 15000,
  // Force-exit Jest after all tests complete. The Express app registers timers
  // (rate-limit windows, etc.) that keep the event loop alive after `await
  // request(app)...` resolves. Without this, `npm test` hangs in CI even when
  // every test passes.
  forceExit: true,
  // Global setup — set minimum env vars so modules that call requireEnv() at
  // module-load time don't throw before tests have a chance to mock them.
  globalSetup: '<rootDir>/tests/helpers/globalSetup.js',
};
