const path = require('path');
const CopyPlugin = require('copy-webpack-plugin');
const webpack = require('webpack');

// Standard ignore patterns for static asset copying
const ignorePatterns = ['**/*.test.js', '**/__tests__/**', '**/*.md', '**/*.ts', '**/*.tsx'];

// Browser-specific store configuration injected at build time
const chromeExtensionId = process.env.CHROME_EXTENSION_ID || 'algorecall';
const safariAppId = process.env.SAFARI_APP_ID;

const BROWSER_STORE_CONFIG = {
  chrome: {
    storeName: 'Chrome Web Store',
    reviewUrl: `https://chromewebstore.google.com/detail/${chromeExtensionId}/reviews`,
  },
  firefox: {
    storeName: 'Firefox Add-ons',
    reviewUrl: 'https://addons.mozilla.org/firefox/addon/algorecall/reviews/',
  },
  safari: {
    storeName: 'App Store',
    reviewUrl: safariAppId
      ? `https://apps.apple.com/app/algorecall/id${String(safariAppId).replace(/^id/i, '')}`
      : 'https://apps.apple.com/app/algorecall',
  },
};

module.exports = (env, argv) => {
  const targetBrowser = (env && env.target) ? env.target : 'chrome';
  const isDevBuild = argv?.mode === 'development';
  const buildPath = path.resolve(__dirname, 'dist', targetBrowser);
  const storeConfig = BROWSER_STORE_CONFIG[targetBrowser] || BROWSER_STORE_CONFIG.chrome;

  return {
    target: "web",
  mode: 'production',
  entry: {
    // Bundles
    config: './features/tracker/config/fsrsConfig.tsx',
    fsrsScheduler: './features/tracker/scheduler/fsrsScheduler.ts',

    // Core Extension Scripts
    'background/background': './background/background.ts',
    'content/content': './content/content.ts',

    // Common & Page Scripts
    'features/common/theme-sync': './features/common/theme-sync.ts',
    'features/common/websites/websites': './features/common/websites/websites.tsx',
    'features/common/tags/tags': './features/common/tags/tags.tsx',
    'features/common/data/data': './features/common/data/data.tsx',
    'features/common/help/help': './features/common/help/help.tsx',
    'features/common/welcome/welcome': './features/common/welcome/welcome.tsx',
    'features/common/settings/settings': './features/common/settings/settings.tsx',

    // Feature UIs
    'features/highlighter/manager/highlights': './features/highlighter/manager/highlights.tsx',
    'features/highlighter/options/highlightOptions': './features/highlighter/options/highlightOptions.tsx',
    'features/tracker/editor/editor': './features/tracker/editor/editor.tsx',
    'features/tracker/drafts/drafts': './features/tracker/drafts/drafts.tsx',

    // Dashboard UIs
    'features/dashboard/popup/popup': './features/dashboard/popup/popup.tsx',
    'features/dashboard/analytics/analytics': './features/dashboard/analytics/analytics.tsx',
    'features/dashboard/heatmap/heatmap': './features/dashboard/heatmap/heatmap.tsx',
    'features/dashboard/pomodoro/pomodoro': './features/dashboard/pomodoro/pomodoro.tsx',
    'features/dashboard/history/history': './features/dashboard/history/history.tsx',
    'features/dashboard/forecast/forecast': './features/dashboard/forecast/forecast.tsx',
    'features/dashboard/studyplan/studyplan': './features/dashboard/studyplan/studyplan.tsx',
    'features/dashboard/summary/summary': './features/dashboard/summary/summary.tsx',
    'features/dashboard/interleaved/interleaved': './features/dashboard/interleaved/interleaved.tsx'
  },
  output: {
    path: buildPath,
    filename: (pathData) =>
      ['config', 'fsrsScheduler'].includes(pathData.chunk.name)
        ? 'dist/[name].bundle.js'
        : '[name].js',
    chunkFilename: 'dist/[id].bundle.js',
    assetModuleFilename: 'dist/[hash][ext][query]',
    publicPath: 'auto',
    clean: true
  },
  devtool: 'inline-source-map',
  optimization: {
    minimizeOptions: {
      javascript: {
        compress: { passes: 2 },
        format: { asciiOnly: true },
      },
    },
  },
  module: {
    rules: [
      {
        test: /\.(ts|tsx)$/,
        use: {
          loader: 'ts-loader',
          options: {
            compilerOptions: {
              noEmit: false
            }
          }
        },
        exclude: /node_modules/
      },
      {
        test: /\.wasm$/,
        type: "asset/resource",
        generator: {
          filename: 'dist/[name][ext]'
        }
      },

      {
        test: /\.mjs$/,
        type: "javascript/auto"
      }
    ]
  },
  resolve: {
    extensions: ['.ts', '.tsx', '.js', '.jsx'],
    extensionAlias: {
      '.js': ['.ts', '.tsx', '.js', '.jsx']
    },
    alias: {
      '@common': path.resolve(__dirname, 'features/common'),
      '@tracker': path.resolve(__dirname, 'features/tracker'),
      '@dashboard': path.resolve(__dirname, 'features/dashboard'),
    },
    fallback: {
      fs: false,
      path: false,
      worker_threads: false,
      module: false
    },
    conditionNames: ["browser", "import", "module", "default"]
  },
  plugins: [
    // Inject build-time browser-specific constants into all bundled modules.
    // These replace __BROWSER_TARGET__, __STORE_NAME__, __STORE_REVIEW_URL__ at compile time
    // so no runtime browser detection is needed for store-specific strings/URLs.
    new webpack.DefinePlugin({
      '__BROWSER_TARGET__': JSON.stringify(targetBrowser),
      '__STORE_NAME__': JSON.stringify(storeConfig.storeName),
      '__STORE_REVIEW_URL__': JSON.stringify(storeConfig.reviewUrl),
      '__IS_DEV__': JSON.stringify(isDevBuild),
    }),
    new CopyPlugin({
      patterns: [
        { from: `browser/${targetBrowser}/manifest.json`, to: 'manifest.json' },
        { from: 'icons', to: 'icons', noErrorOnMissing: true },
        { from: 'background', to: 'background', noErrorOnMissing: true, globOptions: { ignore: ignorePatterns } },
        { from: 'content', to: 'content', noErrorOnMissing: true, globOptions: { ignore: ignorePatterns } },
        { from: 'features', to: 'features', noErrorOnMissing: true, globOptions: { ignore: ignorePatterns } }
      ]
    })
  ]
  };
};