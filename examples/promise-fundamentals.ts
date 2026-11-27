export async function fundamentals() {
  const trace: string[] = ['sync'];
  const created = new Promise<number>((resolve) => {
    trace.push('executor');
    resolve(2);
  });
  const chained = created.then((value) => value * 3);
  trace.push('scheduled');
  const value = await chained;
  trace.push(`await:${value}`);
  let syncError: string,
    asyncError = '';
  try {
    throw Error('sync');
  } catch (error) {
    syncError = (error as Error).message;
  }
  try {
    await Promise.reject(Error('rejected'));
  } catch (error) {
    asyncError = (error as Error).message;
  }
  const sequence: string[] = [];
  async function job(name: string) {
    sequence.push(`start:${name}`);
    await Promise.resolve();
    sequence.push(`end:${name}`);
    return name;
  }
  await job('a');
  await job('b');
  const sequential = [...sequence];
  sequence.length = 0;
  const all = await Promise.all([job('a'), job('b')]);
  const concurrent = [...sequence];
  const settled = await Promise.allSettled([
    Promise.resolve('ok'),
    Promise.reject(Error('fail')),
  ]);
  const race = await Promise.race([
    Promise.resolve('first'),
    new Promise<never>(() => {}),
  ]);
  const any = await Promise.any([
    Promise.reject(Error('skip')),
    Promise.resolve('success'),
  ]);
  return {
    trace,
    value,
    syncError,
    asyncError,
    sequential,
    concurrent,
    all,
    settled: settled.map((result) => result.status),
    race,
    any,
  };
}
if (import.meta.main)
  console.log(JSON.stringify(await fundamentals(), null, 2));
