import {refractor} from 'refractor/core';
import type {RootContent} from 'hast';
import bash from 'refractor/bash';
import powershell from 'refractor/powershell';
import javascript from 'refractor/javascript';
import typescript from 'refractor/typescript';
import jsx from 'refractor/jsx';
import tsx from 'refractor/tsx';
import python from 'refractor/python';
import markup from 'refractor/markup';
import css from 'refractor/css';
import scss from 'refractor/scss';
import json from 'refractor/json';
import sql from 'refractor/sql';
import rust from 'refractor/rust';
import go from 'refractor/go';
import java from 'refractor/java';
import c from 'refractor/c';
import cpp from 'refractor/cpp';
import csharp from 'refractor/csharp';
import yaml from 'refractor/yaml';
import markdown from 'refractor/markdown';

for (const grammar of [bash, powershell, javascript, typescript, jsx, tsx, python, markup, css, scss, json, sql, rust, go, java, c, cpp, csharp, yaml, markdown]) refractor.register(grammar);

export interface CodeToken {readonly text: string; readonly className: string;}
const aliases: Record<string, string> = {sh: 'bash', shell: 'bash', zsh: 'bash', ps1: 'powershell', html: 'markup', cs: 'csharp', rs: 'rust'};
const categories: Record<string, string> = {
  comment: 'comment', prolog: 'comment', doctype: 'comment', cdata: 'comment',
  keyword: 'keyword', atrule: 'keyword', important: 'keyword', boolean: 'number', number: 'number', constant: 'number',
  string: 'string', char: 'string', 'attr-value': 'string', regex: 'string', 'template-string': 'string',
  function: 'function', 'function-variable': 'function', 'class-name': 'type', builtin: 'type',
  property: 'property', 'attr-name': 'property', selector: 'property', tag: 'keyword',
  operator: 'operator', punctuation: 'punctuation',
};

/** Tokenize once for both editable DOM and Spartan display; never parse code as HTML. */
export function highlightCode(code: string, hint: string): CodeToken[] {
  const key = hint.trim().toLowerCase();
  const language = aliases[key] ?? key;
  // Bound synchronous work while typing; unknown and plain-text fences stay literal.
  if (!language || code.length > 50000 || !refractor.registered(language)) return [{text: code, className: ''}];
  const result: CodeToken[] = [];
  const visit = (node: RootContent, inherited = ''): void => {
    if (node.type === 'text') {
      const previous = result.at(-1);
      if (previous?.className === inherited) result[result.length - 1] = {text: previous.text + node.value, className: inherited};
      else result.push({text: node.value, className: inherited});
    } else if (node.type === 'element') {
      const classes = node.properties.className;
      const category = Array.isArray(classes) ? classes.map(value => categories[String(value)]).find(Boolean) : undefined;
      for (const child of node.children) visit(child, category ? `code-token-${category}` : inherited);
    }
  };
  for (const node of refractor.highlight(code, language).children) visit(node);
  return result;
}

export function highlightedCodeLines(code: string, language: string): CodeToken[][] {
  const lines: CodeToken[][] = [[]];
  for (const token of highlightCode(code, language)) {
    token.text.split('\n').forEach((text, index) => {
      if (index) lines.push([]);
      if (text) lines.at(-1)!.push({text, className: token.className});
    });
  }
  return lines;
}
