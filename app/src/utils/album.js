// 只在用户主动打开选图页后访问 Android 媒体库。其他平台仍由系统提供照片。
let pending;
export function choosePhotos({ count, success }) {
  if (pending) return;
  const open = (files) => {
    pending = { count, files, success };
    uni.navigateTo({
      url: '/pages/album/album',
      fail: () => { pending = null; uni.showToast({ title:'无法打开相册', icon:'none' }); },
    });
  };
  if (typeof plus !== 'undefined' && plus.os.name === 'Android') open(null);
  else uni.chooseImage({ count, sizeType:['original'], sourceType:['album'], success: r => open(r.tempFilePaths) });
}

export function takeAlbumRequest() {
  const request = pending;
  pending = null;
  return request;
}

export function requestPhotos() {
  return new Promise((resolve) => {
    const Build = plus.android.importClass('android.os.Build');
    const permission = Build.VERSION.SDK_INT >= 33 ? 'READ_MEDIA_IMAGES' : 'READ_EXTERNAL_STORAGE';
    plus.android.requestPermissions(['android.permission.' + permission],
      r => resolve(!!r.granted?.length), () => resolve(false));
  });
}

// 按最后一张的 ID 取下一批，不把完整相册载入逻辑层。
export function recentPhotos(before, limit=48) {
  const media = plus.android.importClass('android.provider.MediaStore$Images$Media');
  const resolver = plus.android.runtimeMainActivity().getContentResolver();
  plus.android.importClass(resolver);
  const selection = '_size > 0 AND _data IS NOT NULL' + (before ? ' AND _id < '+Number(before) : '');
  const cursor = resolver.query(media.EXTERNAL_CONTENT_URI, ['_id','_data'], selection, null, '_id DESC');
  if (!cursor) throw Error('无法访问相册');
  plus.android.importClass(cursor);
  const files = [];
  try {
    while (files.length < limit && cursor.moveToNext()) {
      const path = cursor.getString(1);
      if (path && path.startsWith('/')) files.push({ id: cursor.getString(0), path: 'file://' + path });
    }
    return { files, more: files.length === limit };
  } finally { cursor.close(); }
}
