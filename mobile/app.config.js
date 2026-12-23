// app.json에 빌드할 때만 정하는 값을 더한다.
// MILLER_BASE_URL: 웹앱을 하위 경로에 올릴 때(GitHub Pages는 /miller-code). 컴퓨터가 직접 내려줄 때는 비워 둔다.
module.exports = ({ config }) => {
  const baseUrl = (process.env.MILLER_BASE_URL ?? '').replace(/\/+$/, '')
  return baseUrl ? { ...config, experiments: { ...config.experiments, baseUrl } } : config
}
