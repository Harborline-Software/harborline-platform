import { resolve } from 'node:path'
const aggregate = resolve(import.meta.dirname, '../hlp.ui.button/node_modules')
export default {
  resolve: { alias: {
    react: resolve(aggregate, 'react'),
    'react-dom': resolve(aggregate, 'react-dom'),
    '@testing-library/react': resolve(aggregate, '@testing-library/react'),
    '@testing-library/user-event': resolve(aggregate, '@testing-library/user-event'),
    '@testing-library/jest-dom': resolve(aggregate, '@testing-library/jest-dom'),
    '@harborline-platform/hlp.ui.default-strings': resolve(import.meta.dirname, '../hlp.ui.default-strings/src/index.ts'),
    '@harborline-platform/hlp.ui.locale-provider': resolve(import.meta.dirname, '../hlp.ui.locale-provider/src/index.ts'),
  } },
  test: { globals: true, environment: 'jsdom', setupFiles: ['./src/test-setup.ts'], css: false },
}
