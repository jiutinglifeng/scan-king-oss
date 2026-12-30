// 页面之间传递的临时数据（逻辑层所有页面共用一个 JS 环境，模块级变量就是共享的）。
// 拍照页 → 处理页：pending = { mode: 'doc'|'card', raws: [相对路径], docId?, cardType?, replacePage? }
export const session = {
  cameraTest: 0, // 仅下一次进入内置相机生效
  pending: null,
  appendRaws: null, // 处理页点“添加”去补拍，拍完的照片从这里交回处理页
  activeDocId: '', // 拍照页、处理页正在写的文档目录，启动清理时不能删
  dirty: false, // 文档数据变了，列表页回来时要刷新
};
