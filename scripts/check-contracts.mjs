import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import ts from 'typescript';

// Declaration checks deliberately exclude implementation bodies and imports.
// HTTP behavior and runtime ORM semantics still require the E2E suites.
const root = new URL('../', import.meta.url);
const baseline = new URL(
  '../__test__/contracts/declarations.json',
  import.meta.url,
);
const printer = ts.createPrinter({ removeComments: true });
const contracts = {};

async function visit(directory) {
  for (const entry of await readdir(new URL(directory, root), {
    withFileTypes: true,
  })) {
    const filename = `${directory}/${entry.name}`;
    if (entry.isDirectory()) {
      await visit(filename);
      continue;
    }
    if (!filename.endsWith('.ts') || filename.endsWith('.spec.ts')) continue;
    const source = ts.createSourceFile(
      filename,
      await readFile(new URL(filename, root), 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    );
    const print = (node) =>
      printer.printNode(ts.EmitHint.Unspecified, node, source);
    const decorators = (node) =>
      (ts.canHaveDecorators(node) ? (ts.getDecorators(node) ?? []) : []).map(
        print,
      );
    for (const declaration of source.statements.filter(ts.isClassDeclaration)) {
      const annotations = decorators(declaration);
      const isController = annotations.some((value) =>
        value.startsWith('@Controller('),
      );
      const isEntity = annotations.some((value) =>
        value.startsWith('@Entity('),
      );
      const isDto = declaration.name?.text.endsWith('Dto');
      if (!isController && !isEntity && !isDto) continue;
      contracts[`${path.posix.dirname(filename)}:${declaration.name.text}`] = {
        decorators: annotations,
        extends: declaration.heritageClauses?.map(print) ?? [],
        members: declaration.members
          .filter((member) => !ts.isConstructorDeclaration(member))
          .map((member) => ({
            name: member.name ? print(member.name) : '',
            decorators: decorators(member),
            type: member.type ? print(member.type) : null,
            optional: Boolean(member.questionToken),
            initializer:
              ts.isPropertyDeclaration(member) && member.initializer
                ? print(member.initializer)
                : null,
            parameters: ts.isMethodDeclaration(member)
              ? member.parameters.map(print)
              : [],
          })),
      };
    }
  }
}

await visit('src');
const ordered = Object.fromEntries(
  Object.entries(contracts)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, declaration]) => [
      name,
      createHash('sha256').update(JSON.stringify(declaration)).digest('hex'),
    ]),
);
if (process.argv.includes('--write')) {
  await writeFile(baseline, JSON.stringify(ordered, null, 2) + '\n');
  console.log(
    `Recorded ${Object.keys(ordered).length} controller, DTO, and entity declarations.`,
  );
} else {
  assert.deepStrictEqual(
    ordered,
    JSON.parse(await readFile(baseline, 'utf8')),
    'Controller, DTO, or entity declarations changed. Review the contract before updating the baseline.',
  );
  console.log(
    `Verified ${Object.keys(ordered).length} controller, DTO, and entity declarations.`,
  );
}
