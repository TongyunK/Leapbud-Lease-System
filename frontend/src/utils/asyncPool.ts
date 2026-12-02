/**
 * 有限并发映射：最多同时跑 `concurrency` 个 worker，按输入顺序返回结果。
 */
export async function mapPool<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const list = [...items]
  if (!list.length) return []
  const results = new Array<R>(list.length)
  let next = 0
  const limit = Math.max(1, Math.min(Math.trunc(concurrency) || 1, list.length))

  async function run() {
    while (true) {
      const i = next
      next += 1
      if (i >= list.length) return
      results[i] = await worker(list[i], i)
    }
  }

  await Promise.all(Array.from({ length: limit }, () => run()))
  return results
}
