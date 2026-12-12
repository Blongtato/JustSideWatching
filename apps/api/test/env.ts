import path from 'node:path';

const root = path.resolve(__dirname, '..');

/** Environment for the API test suite (also applied by the global setup). */
export const testEnv: Record<string, string> = {
      NODE_ENV: 'test',
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/nexus_test?schema=public',
      JWT_ACCESS_SECRET: 'test-access-secret-0123456789abcdef0123456789',
      JWT_REFRESH_SECRET: 'test-refresh-secret-0123456789abcdef0123456789',
      RATE_LIMIT_DISABLED: 'true',
      BCRYPT_ROUNDS: '4',
      MEDIA_ROOT: path.join(root, 'storage/test-media'),
      STORAGE_DIR: path.join(root, 'storage/test-cache'),
      HTTP_SOURCE_ALLOWED_HOSTS: 'media.example.org,127.0.0.1',
      HTTP_SOURCE_ALLOW_PRIVATE_HOSTS: '127.0.0.1',
      TORRENT_DHT_ENABLED: 'false',
      TORRENT_METADATA_TIMEOUT_SECONDS: '20',
      STREAM_MAX_SESSIONS_PER_USER: '3',
      STREAM_IDLE_TIMEOUT_MINUTES: '1',
      BACKGROUND_JOBS_ENABLED: 'false',
      DEMO_HTTP_BASE_URL: 'http://127.0.0.1:18090',
      PROVIDER_ALLOW_PRIVATE_HOSTS: '127.0.0.1',
      PROVIDER_SECRET_KEY: 'test-provider-secret-0123456789',
      PROVIDER_HEALTH_INTERVAL_MINUTES: '0',
      LOG_LEVEL: 'silent',
    };
