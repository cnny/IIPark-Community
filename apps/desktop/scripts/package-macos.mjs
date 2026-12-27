#!/usr/bin/env node
import path from 'node:path'
import { packageMac } from './macos-release.mjs'

await packageMac({
  appId: 'com.iipark.community',
  addResources({ app, copy }) {
    copy('LICENSE', path.join(app, 'LICENSE'))
  }
})
