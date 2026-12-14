// The opt-in PAPER release uses a stable asset namespace per Git commit.
// Local development and ordinary Next builds retain their default settings.
const sha = process.env.WEINSTEIN_WEB_SHA;
if (sha !== undefined && !/^[0-9a-f]{40}$/.test(sha)) throw Error('Invalid web revision');

export default sha ? {
  generateBuildId: async () => sha,
  experimental: {cpus: 1},
  poweredByHeader: false
} : {};
