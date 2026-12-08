const { existsSync } = require('node:fs')
const { join } = require('node:path')

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return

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
