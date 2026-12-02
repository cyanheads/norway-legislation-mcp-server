/** @fileoverview Stream and validate one Lovdata archive without filesystem extraction. @module mirror/archive */
import { createReadStream } from 'node:fs';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { extract } from 'tar-stream';
import bunzip from 'unbzip2-stream';
import { MirrorFailure, type PackageBuild } from './source.js';

const consolidated = {
  laws: new Set(['nl']),
  central: new Set(['sf', 'del', 'ins', 'stv']),
};

function expectedPath(build: PackageBuild, raw: string, directory: boolean): boolean {
  const name = directory ? raw.replace(/\/$/u, '') : raw;
  const components = name.split('/');
  const root = components[0] ?? '';
  if (build.family === 'laws' || build.family === 'central') {
    if (!consolidated[build.family].has(root)) return false;
    if (directory) return components.length === 1;
    return (
      components.length === 2 &&
      (build.family === 'laws' ? /^nl-[0-9a-z-]+\.xml$/iu : /^sf-[0-9a-z-]+\.xml$/iu).test(
        components[1] ?? '',
      )
    );
  }
  const avd1 = build.family === 'gazette1';
  if (root !== (avd1 ? 'lti' : 'ltii')) return false;
  if (directory && components.length === 1) return true;
  const year = components[1] ?? '';
  if (
    !/^\d{4}$/u.test(year) ||
    Number(year) < Number(build.firstYear) ||
    Number(year) > Number(build.lastYear)
  ) {
    return false;
  }
  if (directory) return components.length === 2;
  const member = components[2] ?? '';
  return (
    components.length === 3 &&
    (avd1 ? /^(?:nl|sf)-[0-9a-z-]+\.xml$/iu : /^lf-[0-9a-z-]+\.xml$/iu).test(member)
  );
}

/** Validate source paths, UTF-8 and stream completion while processing members serially. */
export async function readArchive(
  path: string,
  build: PackageBuild,
  signal: AbortSignal,
  onDocument: (html: string, member: string) => void,
): Promise<void> {
  const tar = extract();
  const seen = new Set<string>();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let trailingZeros = 0;
  const terminator = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      let tail = chunk.length;
      while (tail > 0 && chunk[tail - 1] === 0) tail--;
      trailingZeros = (tail === 0 ? trailingZeros : 0) + chunk.length - tail;
      callback(null, chunk);
    },
    flush(callback) {
      callback(trailingZeros >= 1024 ? undefined : new MirrorFailure('missing_tar_terminator'));
    },
  });
  let documents = 0;
  tar.on('entry', (header, stream, next) => {
    async function readMember() {
      signal.throwIfAborted();
      const directory = header.type === 'directory';
      if (!(directory || header.type === 'file') || !expectedPath(build, header.name, directory)) {
        throw new MirrorFailure('invalid_archive_member');
      }
      const name = header.name.replace(/\/$/u, '');
      if (seen.has(name)) throw new MirrorFailure('duplicate_archive_member');
      seen.add(name);
      if (directory) {
        if (header.size !== 0) throw new MirrorFailure('invalid_archive_directory');
        stream.resume();
        return;
      }
      const chunks: Uint8Array[] = [];
      for await (const chunk of stream) {
        if (!(chunk instanceof Uint8Array)) throw new MirrorFailure('invalid_archive_chunk');
        chunks.push(chunk);
      }
      signal.throwIfAborted();
      try {
        onDocument(decoder.decode(Buffer.concat(chunks)), name);
      } catch (cause) {
        if (cause instanceof MirrorFailure) throw cause;
        throw new MirrorFailure('invalid_document', { cause });
      }
      documents++;
    }
    readMember().then(
      () => next(),
      (error) => next(error),
    );
  });
  try {
    await pipeline(createReadStream(path), bunzip(), terminator, tar, { signal });
  } catch (cause) {
    signal.throwIfAborted();
    if (cause instanceof MirrorFailure) throw cause;
    throw new MirrorFailure('invalid_archive', { cause });
  }
  if (!documents) throw new MirrorFailure('empty_archive');
}
