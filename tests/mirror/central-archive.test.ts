/** @fileoverview All four bases in the central package use the sf- filename prefix. @module tests/mirror/central-archive */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { readArchive } from '../../src/mirror/archive.js';

it('reads sf- filenames from regulation, delegation, instruction and resolution directories', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'norlaw-central-test-'));
  const path = join(directory, 'central.tar.bz2');
  const archive = Buffer.from(
    'QlpoOTFBWSZTWY0+TtkAAQZdgcqAQAP9hQBgZ2cfQAAECAgwANgGMJiaDBGIZGEwxhMTQYIxDIwmBVERGSeoPKeUeoGjaj9Ut8HQpEk6RIibohEM/G+epmYjyMjkMCISRMklT3JNTv++L8zA2kRiSEUN94uDYvMiSpRyKipWhMLjY885ku3OZrg7FjQXipbrQ1h8noX8H5Iscx+8H9ibYFjpkOxYUsZWNCD/F3JFOFCQjT5O2Q==',
    'base64',
  );
  try {
    await writeFile(path, archive);
    const members: string[] = [];
    await readArchive(
      path,
      {
        filename: 'gjeldende-sentrale-forskrifter.tar.bz2',
        family: 'central',
        lastModified: '2026-12-01T00:00:00Z',
        sizeBytes: archive.length,
      },
      new AbortController().signal,
      (_html, member) => members.push(member),
    );
    expect(members).toEqual([
      'sf/sf-20000101-0001.xml',
      'del/sf-20000101-0001.xml',
      'ins/sf-20000101-0001.xml',
      'stv/sf-20000101-0001.xml',
    ]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
