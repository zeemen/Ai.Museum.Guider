#!/usr/bin/env node
/* 根目录入口：发布平台的 Node 项目探测会找根级 server.js，
 * 这里只做一次转发，真正的实现在 server/app-server.js。 */
'use strict'
require('./server/app-server.js')
