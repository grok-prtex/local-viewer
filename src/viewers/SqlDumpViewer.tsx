import { useState } from 'react';
import { t } from '../i18n';
import TextViewer from './TextViewer';
import SqlViewer, { type DumpReport } from './SqlViewer';

/** 問題の種類ごとの見出しと説明（影響の大きさは info / warn） */
const WHAT: Record<string, { title: () => string; why: () => string }> = {
  table: { title: () => t('CREATE TABLE（表の定義）'), why: () => t('表の定義が SQLite で読めませんでした。') },
  insert: { title: () => t('INSERT / COPY（データの行）'), why: () => t('行が入れられませんでした。表が作れなかった、または列の数や型が合わない場合です。') },
  view: { title: () => t('CREATE VIEW（ビュー）'), why: () => t('ビューの中身が MySQL / PostgreSQL 独自の書き方のため、SQLite では作れませんでした。') },
  trigger: { title: () => t('CREATE TRIGGER（トリガー）'), why: () => t('トリガーは SQLite と書き方が違うため、読み込んでいません。表のデータには影響しません。') },
  routine: { title: () => t('関数・プロシージャ・型など'), why: () => t('SQLite にない機能のため、読み込んでいません。表のデータには影響しません。') },
  constraint: { title: () => t('制約・索引・列の細かな設定'), why: () => t('表の見え方には影響しないため、読み込んでいません。') },
  alter: { title: () => t('ALTER（構造の変更）'), why: () => t('構造の変更が SQLite で実行できませんでした。列が足りない・多い場合があります。') },
  modify: { title: () => t('UPDATE / DELETE'), why: () => t('データの変更が実行できませんでした。') },
  include: { title: () => t('他のファイルを読み込む命令'), why: () => t('このファイルだけでは中身が分かりません。参照先のファイルも開いてください。') },
  other: { title: () => t('その他の文'), why: () => t('SQLite で実行できませんでした。') },
};
/** ソースとして表示する先頭の大きさ。取り込みは全体を読むが、色付きの表示は重いので先頭だけ */
const SRC_MAX = 1 << 20;
const DIALECT: Record<string, () => string> = { sqlite: () => t('SQLite'), mysql: () => t('MySQL / MariaDB'), postgres: () => t('PostgreSQL'), generic: () => t('汎用 SQL') };

function Report({ r, tables }: { r: DumpReport; tables: number }) {
  const bad = r.problems.filter((p) => p.level === 'warn');
  const info = r.problems.filter((p) => p.level === 'info');
  const n = (a: { count: number }[]) => a.reduce((x, p) => x + p.count, 0);
  const skipped = r.ignored.session + r.ignored.admin + r.ignored.select;
  return (
    <div className={'dump-report' + (bad.length ? ' warn' : '')} data-testid="dump-report">
      <p className="dump-sum" data-testid="dump-summary">
        {t('{0} 形式として読み込みました：表 {1} 件・{2} 行', (DIALECT[r.dialect] ?? DIALECT.generic)(), tables.toLocaleString(), r.rows.toLocaleString())}
        {bad.length > 0 && <strong>{'　' + t('読めなかった文 {0} 件', n(bad).toLocaleString())}</strong>}
      </p>
      {r.stopped === 'size' && <p className="dump-stop" data-testid="dump-stopped">{t('データが大きすぎるため、途中で読み込みを止めました（先頭 {0} 行まで）。', r.rows.toLocaleString())}</p>}
      {r.fallbackCount > 0 && <p className="hint">{t('{0} 件の表は、定義を SQLite で読めなかったため、列名と大まかな型だけで作りました（制約・既定値・索引は含みません）。', r.fallbackCount.toLocaleString())}</p>}
      {(bad.length > 0 || info.length > 0 || skipped > 0) && (
        <details open={bad.length > 0} className="dump-details">
          <summary>{t('読み込めなかった部分と理由')}</summary>
          {bad.length > 0 && <ul data-testid="dump-problems">
            {bad.map((p, i) => (
              <li key={i}><b>{(WHAT[p.code] ?? WHAT.other).title()}</b>　{t('{0} 件', p.count.toLocaleString())}
                <div className="why">{(WHAT[p.code] ?? WHAT.other).why()}</div>
                <div className="msg mono">{p.message}{p.sample ? ' ｜ ' + p.sample.replace(/\s+/g, ' ').slice(0, 110) : ''}</div></li>
            ))}
          </ul>}
          {info.length > 0 && <p className="hint">{t('表の中身に影響しないもの：{0} 件（制約・索引・列の細かな設定。読み込んでいません）', n(info).toLocaleString())}</p>}
          {skipped > 0 && <p className="hint">{t('実行しなかった文：{0} 件（設定・権限・SELECT など。表の中身には影響しません）', skipped.toLocaleString())}</p>}
        </details>
      )}
    </div>
  );
}

/** .sql：ソース（色付き）と、中身をメモリ上の SQLite に読み込んだテーブルの 2 つの見方 */
export default function SqlDumpViewer({ file }: { file: File }) {
  const [tab, setTab] = useState<'src' | 'tables'>('src');
  const [rep, setRep] = useState<{ r: DumpReport; tables: number } | null>(null);
  return (
    <div className="dump">
      <div className="dump-head">
        <div className="tabs dump-tabs" role="tablist">
          <button role="tab" aria-selected={tab === 'src'} className={tab === 'src' ? 'on' : ''} onClick={() => setTab('src')} data-testid="dump-tab-src">{t('ソース')}</button>
          <button role="tab" aria-selected={tab === 'tables'} className={tab === 'tables' ? 'on' : ''} onClick={() => setTab('tables')} data-testid="dump-tab-tables">{t('テーブル')}{rep ? ` · ${rep.tables}` : ''}</button>
        </div>
        <span className="hint-inline">{t('SQL ファイルは実行せず、このブラウザの中の SQLite に読み込んで表示します。')}</span>
      </div>
      {rep && <Report r={rep.r} tables={rep.tables} />}
      {/* 切り替えても読み込み・表示の状態を保つため、どちらも置いたまま隠す */}
      <div hidden={tab !== 'tables'}><SqlViewer file={file} dump onReport={(r, tables) => r && setRep({ r, tables })} /></div>
      <div hidden={tab !== 'src'}><TextViewer file={file} maxBytes={SRC_MAX} /></div>
    </div>
  );
}
