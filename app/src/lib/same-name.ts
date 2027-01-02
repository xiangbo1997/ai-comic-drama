/**
 * 重名的作品写明是第几部，才分得清。编号由创建时间开头，按编号排就是按建立先后，
 * 所以每一页看到的“第几部”都一样，不随最近打开的顺序变。
 */
export function workNames(works: readonly { id: string; title: string }[]) {
  const seen = new Map<string, number>();
  return new Map(
    [...works]
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map(({ id, title }) => {
        const nth = (seen.get(title) ?? 0) + 1;
        seen.set(title, nth);
        return [id, nth > 1 ? `${title}，同名第 ${nth} 部` : title];
      })
  );
}
