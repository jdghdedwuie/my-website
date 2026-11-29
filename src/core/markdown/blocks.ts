/**
 * Делит markdown на блоки по пустым строкам (не разрывая ``` и $$).
 * Завершённые блоки не меняются при стриминге, поэтому их рендер можно мемоизировать — перерисовывается только хвост.
 */
export function splitBlocks(text: string): string[] {
  const blocks: string[] = [];
  let cur: string[] = [];
  let fence = false;
  let math = false;
  const flush = () => {
    if (cur.length) blocks.push(cur.join('\n'));
    cur = [];
  };
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (t.startsWith('```') || t.startsWith('~~~')) fence = !fence;
    else if (!fence && t === '$$') math = !math;
    if (t === '' && !fence && !math) {
      flush();
      continue;
    }
    cur.push(line);
  }
  flush();
  return blocks;
}
