import { readdirSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

import * as ast from 'typescript/unstable/ast'
import { API, type Project } from 'typescript/unstable/sync'

type Graph = Map<string, Set<string>>
type Report = (message: string) => void

const io = new Set([
  'window',
  'document',
  'navigator',
  'localStorage',
  'sessionStorage',
  'fetch',
  'WebSocket',
  'XMLHttpRequest',
  'indexedDB',
  'setTimeout',
  'setInterval',
  'requestAnimationFrame',
])
const isCode = /\.[cm]?[jt]sx?$/
const isTest = /(^test\/|\.(?:test|typecheck)\.tsx?$)/
const isModel = /^(library|features\/[^/]+)\/model\//
const feature = (file: string) => /^features\/([^/]+)\//.exec(file)?.[1]

function addEdge(graph: Graph, from: string, to: string) {
  const edges = graph.get(from) ?? new Set<string>()
  edges.add(to)
  graph.set(from, edges)
}

function checkCycles(graph: Graph, report: Report) {
  const visited = new Set<string>()
  const stack: string[] = []
  function visit(file: string) {
    const index = stack.indexOf(file)
    if (index >= 0) {
      report('A4 cycle ' + [...stack.slice(index), file].join(' -> '))
      return
    }
    if (visited.has(file)) return
    visited.add(file)
    stack.push(file)
    graph.get(file)?.forEach(visit)
    stack.pop()
  }
  for (const file of graph.keys()) visit(file)
}

function checkDependency(from: string, to: string, report: Report) {
  const origin = feature(from)
  const destination = feature(to)
  if (isTest.test(to)) report('A2 runtime imports tests')
  if (from.startsWith('ui-kit/') && !to.startsWith('ui-kit/'))
    report('A2 UI kit depends on the viewer')
  if (from.startsWith('library/') && (destination || to.startsWith('app/')))
    report('A2 library depends on a screen')
  if (origin && to.startsWith('app/')) report('A2 feature depends on app')
  if (isModel.test(from) && !isModel.test(to)) report('A1 model imports presentation or I/O')
  if (destination && origin !== destination && to !== 'features/' + destination + '/index.ts') {
    report('A3 import through the public feature entry')
  }
}

function inspectSyntax(source: ast.SourceFile, model: boolean, report: Report) {
  function visit(node: ast.Node) {
    if (
      model &&
      ast.isIdentifier(node) &&
      io.has(node.text) &&
      !(ast.isPropertyAssignment(node.parent) && node.parent.name === node) &&
      !(ast.isPropertySignatureDeclaration(node.parent) && node.parent.name === node)
    ) {
      report('A1 model uses ' + node.text)
    }
    if (ast.isCallExpression(node)) {
      if (ast.isIdentifier(node.expression) && node.expression.text === 'require') {
        report('A3 use an ESM import with a literal path')
      }
      if (node.expression.kind === ast.SyntaxKind.ImportKeyword) {
        const path = node.arguments[0]
        if (!path || !(ast.isStringLiteral(path) || ast.isNoSubstitutionTemplateLiteral(path))) {
          report('A3 computed import')
        }
      }
    }
    node.forEachChild(visit)
  }
  visit(source)
}

function importedNames(node: ast.Node): string[] {
  if (ast.isImportDeclaration(node)) {
    const clause = node.importClause
    const names = clause?.name ? ['default'] : []
    const bindings = clause?.namedBindings
    if (!bindings) return names
    if (ast.isNamespaceImport(bindings)) return ['*']
    return names.concat(bindings.elements.map((item) => (item.propertyName ?? item.name).text))
  }
  if (ast.isExportDeclaration(node) && node.exportClause && ast.isNamedExports(node.exportClause)) {
    return node.exportClause.elements.map((item) => (item.propertyName ?? item.name).text)
  }
  return ['*']
}

function inspectProject(project: Project, root: string, report: Report) {
  const files = new Map<string, string>()
  const sources = new Map<string, ast.SourceFile>()
  const modules: Graph = new Map()
  const features: Graph = new Map()
  const used: Graph = new Map()
  const directory = join(root, 'src')
  for (const path of project.rootFiles) {
    const file = relative(directory, path).split(sep).join('/')
    const source = project.program.getSourceFile(path)
    if (!source) throw new Error('Cannot read ' + path)
    files.set(source.path, file)
    sources.set(file, source)
  }
  for (const path of readdirSync(directory, { recursive: true, withFileTypes: true })) {
    if (path.isDirectory()) continue
    const file = relative(directory, join(path.parentPath, path.name)).split(sep).join('/')
    if (!/^(main\.tsx$|index\.css$|app\/|features\/[^/]+\/|library\/|ui-kit\/|test\/)/.test(file)) {
      report(file + ' A2 unknown source location')
    }
    if (/(^|\/)(common|utils?|helpers?|misc)(\/|\.)/.test(file))
      report(file + ' N1 name the responsibility')
    if (isCode.test(file) && !sources.has(file)) report(file + ' A2 outside tsconfig.app.json')
  }
  const checker = project.checker
  for (const [file, source] of sources) {
    const runtime = !isTest.test(file)
    const model = runtime && isModel.test(file)
    const issue = (message: string) => report(file + ' ' + message)
    if (runtime) inspectSyntax(source, model, issue)
    const symbols = checker.getSymbolAtLocation(source.imports)
    source.imports.forEach((specifier, index) => {
      if (!ast.isStringLiteral(specifier) && !ast.isNoSubstitutionTemplateLiteral(specifier)) return
      const path = symbols[index]?.declarations[0]?.path
      const target = path && files.get(path)
      if (!target) {
        if (
          model &&
          !(
            ast.isImportDeclaration(specifier.parent) &&
            specifier.parent.importClause?.phaseModifier === ast.SyntaxKind.TypeKeyword
          )
        ) {
          issue('A1 external model dependency ' + specifier.text)
        }
        if (/^(\.|@\/)/.test(specifier.text) && !/\.(css|svg)$/.test(specifier.text)) {
          issue('A2 untracked module ' + specifier.text)
        }
        return
      }
      for (const name of importedNames(specifier.parent)) addEdge(used, target, name)
      if (!runtime) return
      checkDependency(file, target, (message) => issue(message + ' -> ' + target))
      addEdge(modules, file, target)
      const from = feature(file)
      const to = feature(target)
      if (from && to && from !== to) addEdge(features, from, to)
    })
  }
  checkCycles(modules, report)
  checkCycles(features, report)
  const reachable = new Set<string>()
  function visit(file: string) {
    if (reachable.has(file)) return
    reachable.add(file)
    modules.get(file)?.forEach(visit)
  }
  visit('main.tsx')
  for (const [file, source] of sources) {
    if (isTest.test(file)) continue
    if (!reachable.has(file)) report(file + ' N2 unreachable from main.tsx')
    if (file === 'library/model/api.gen.ts' || used.get(file)?.has('*')) continue
    const module = checker.getSymbolAtLocation(source)
    if (!module) continue
    for (const item of checker.getExportsOfModule(module)) {
      if (!used.get(file)?.has(item.name)) report(file + ' N3 unused export ' + item.name)
    }
  }
}

export function checkArchitecture(root: string) {
  const api = new API({ cwd: root })
  const issues = new Set<string>()
  try {
    const config = resolve(root, 'tsconfig.app.json')
    const project = api.updateSnapshot({ openProjects: [config] }).getProject(config)
    if (!project) throw new Error('Cannot load ' + config)
    inspectProject(project, root, (message) => issues.add(message))
    return [...issues].sort()
  } finally {
    api.close()
  }
}

if (import.meta.main) {
  const issues = checkArchitecture(process.cwd())
  if (issues.length) {
    console.error(issues.join('\n'))
    process.exitCode = 1
  }
}
