// Remotion CLI（Studio / 渲染导出）打包配置：与 vite.config.ts 的 @kbsrc 策略保持一致（kbsrc.map.mjs）。
// - @kbsrc 指向接入工程的真实路径，契约模块缺失时逐个回退 kbsrc-stub（不再因一个缺文件整包失败）；
// - symlinks:false 只为 tplcards（→ ../template/cards）保留：模板源码的裸导入落回本工程 node_modules；
// - react / react/jsx-runtime / remotion 的去重 Remotion 自带（shared-bundler-config alias），这里补 react-dom。
import path from "node:path";
import { Config } from "@remotion/cli/config";
import { kbsrcMap } from "./kbsrc.map.mjs";

const root = process.cwd();
const kb = kbsrcMap(root);

Config.overrideWebpackConfig((c) => ({
  ...c,
  resolve: {
    ...c.resolve,
    symlinks: false,
    alias: {
      ...(c.resolve?.alias ?? {}),
      "react-dom": path.resolve(root, "node_modules", "react-dom"),
      ...kb.webpackAlias,
      "@tpl": path.resolve(root, "tplcards"),
    },
  },
}));

Config.setOverwriteOutput(true);
// v3 性能升级：对齐 video-shotcraft 工作台，开启 JPEG-92 中间帧 + ANGLE GPU 硬件渲染 + 可配多并发（默认 4）。
// 透明通道导出时 vite.config.ts 会显式传 --image-format=png 覆盖；如需单并发排查可设 WB_CONCURRENCY=1。
Config.setVideoImageFormat("jpeg");
Config.setJpegQuality(92);
Config.setChromiumOpenGlRenderer("angle");
Config.setConcurrency(Math.max(1, Number(process.env.WB_CONCURRENCY || 4)));
