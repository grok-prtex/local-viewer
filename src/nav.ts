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
