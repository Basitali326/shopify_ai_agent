#!/bin/sh
# Azure App Service (Linux) startup. Calls Node directly because node_modules
# may be packaged on Windows, where npm's .bin shims are not executable on Linux.
set -e
cd /home/site/wwwroot
node node_modules/prisma/build/index.js migrate deploy
exec node node_modules/@react-router/serve/bin.js ./build/server/index.js
