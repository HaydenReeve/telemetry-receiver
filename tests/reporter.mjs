// The shared Unit tests check counts lines such as `pass a_test`, and can't read the output of Node's own reporters.
import { inspect } from 'node:util';

export default async function* report(events) {
  for await (const { type, data } of events) {
    const name = data.name?.replaceAll(/\s/g, '_');
    if (type === 'test:pass' && !data.skip) yield `pass ${name}\n`;
    if (type === 'test:fail') yield `FAIL ${name}\n${inspect(data.details.error)}\n`;
    if (type === 'test:stderr') yield data.message;
  }
}
