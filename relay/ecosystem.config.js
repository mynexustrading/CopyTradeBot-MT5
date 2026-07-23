module.exports = {
  apps: [
    {
      name: 'nexus-personal-signal-relay',
      script: './dist/index.js',
      cwd: __dirname,
      watch: false,
      autorestart: true,
      max_memory_restart: '1G',
      env: {
        NODE_ENV: 'production'
      }
    }
  ]
};
