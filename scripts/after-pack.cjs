const { existsSync, readdirSync, rmSync } = require('node:fs')
const { join } = require('node:path')

const KEEP_LOCALES = new Set(['zh-CN.pak', 'en-US.pak'])

function pruneUnpackedRuntime(appOutDir) {
  const localesDir = join(appOutDir, 'locales')
  if (existsSync(localesDir)) {
    let removedLocales = 0
    for (const file of readdirSync(localesDir)) {
      if (!KEEP_LOCALES.has(file)) {
        rmSync(join(localesDir, file), { force: true })
        removedLocales += 1
      }
    }
    console.log(`[afterPack] 已裁剪无用语言包 ${removedLocales} 个，仅保留 zh-CN / en-US`)
  }

  const chromiumLicenses = join(appOutDir, 'LICENSES.chromium.html')
  if (existsSync(chromiumLicenses)) {
    rmSync(chromiumLicenses, { force: true })
    console.log('[afterPack] 已删除 LICENSES.chromium.html')
  }
}

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return

  pruneUnpackedRuntime(context.appOutDir)

  const productFilename = context.packager.appInfo.productFilename
  const exePath = join(context.appOutDir, `${productFilename}.exe`)
  const iconPath = join(context.packager.projectDir, 'build', 'icon.ico')

  if (!existsSync(exePath) || !existsSync(iconPath)) {
    return
  }

  const { rcedit } = await import('rcedit')
  const version = context.packager.appInfo.version

  await rcedit(exePath, {
    icon: iconPath,
    'file-version': version,
    'product-version': version,
    'version-string': {
      ProductName: context.packager.appInfo.productName,
      FileDescription: '面试助手',
      OriginalFilename: `${productFilename}.exe`,
      InternalName: productFilename
    }
  })

  console.log(`[afterPack] 已写入可执行文件图标与版本信息: ${exePath}`)
}
