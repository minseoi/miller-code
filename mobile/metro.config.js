// 데스크톱과 같이 쓰는 코드(../shared)도 묶는다.
const path = require('node:path')
const { getDefaultConfig } = require('expo/metro-config')

const config = getDefaultConfig(__dirname)
config.watchFolders = [path.resolve(__dirname, '../shared')]
module.exports = config
