/**
 * アーカイブの中の画像を、プレビュー画面から前後へ移動するための受け渡し。
 * load はアーカイブ側が持ち、必要なときにだけ中身を取り出します。
 */
export interface FileNav {
  /** 移動先のファイル名（表示用） */
  names: string[];
  /** いま開いている位置 */
  index: number;
  load: (index: number) => Promise<File>;
}

/**
 * macOS などが入れるメタデータ（__MACOSX/ 以下、AppleDouble の ._名前、.DS_Store）かどうか。
 * 前後移動の画像一覧からは外します。
 */
export function isArchiveMeta(name: string): boolean {
  const parts = name.replace(/^\.\//, '').split('/');
  if (parts.includes('__MACOSX')) return true;
  const base = parts[parts.length - 1];
  return base.startsWith('._') || base === '.DS_Store';
}
