import { describe, it, expect } from '@jest/globals';
import { highlightCodeBlocks, SUPPORTED_CODE_LANGUAGES } from '../../../../features/common/codeHighlighter';

describe('highlightCodeBlocks', () => {
  it('registers the expected coding-interview languages', () => {
    expect(SUPPORTED_CODE_LANGUAGES).toEqual(
      expect.arrayContaining(['python', 'javascript', 'typescript', 'java', 'cpp', 'c', 'go', 'rust', 'sql', 'bash', 'json'])
    );
  });

  it('highlights language-tagged fenced code blocks with hljs spans', () => {
    const html = '<pre><code class="language-python">def solve(nums):\n    # two sum\n    return "ok"</code></pre>';
    const result = highlightCodeBlocks(html);

    expect(result).toContain('class="hljs language-python"');
    expect(result).toContain('hljs-keyword');
    expect(result).toContain('hljs-comment');
    expect(result).toContain('hljs-string');
  });

  it('decodes HTML entities before highlighting and preserves generics safely', () => {
    const html = '<pre><code class="language-java">List&lt;String&gt; res = new ArrayList&lt;&gt;();\n// &amp; check</code></pre>';
    const result = highlightCodeBlocks(html);

    expect(result).toContain('hljs-comment');
    expect(result).not.toContain('&amp;lt;');
    expect(result).toContain('&lt;');
  });

  it('keeps escaped script tags safe when highlighting code blocks', () => {
    const html = '<pre><code class="language-javascript">const tag = "&lt;script&gt;alert(1)&lt;/script&gt;";</code></pre>';
    const result = highlightCodeBlocks(html);

    expect(result).not.toContain('<script>');
    expect(result).toContain('&lt;script&gt;');
    expect(result).toContain('hljs-keyword');
  });

  it('auto-highlights untagged code blocks using registered languages', () => {
    const html = '<pre><code>function add(a, b) {\n  return a + b;\n}</code></pre>';
    const result = highlightCodeBlocks(html);

    expect(result).toContain('class="hljs"');
    expect(result).toContain('hljs-keyword');
  });

  it('falls back gracefully for unsupported language tags and empty blocks', () => {
    const unknown = '<pre><code class="language-unknownlang">foo &lt;bar&gt;</code></pre>';
    const empty = '<pre><code>   \n</code></pre>';

    const unknownRes = highlightCodeBlocks(unknown);
    expect(unknownRes).toContain('foo &lt;bar&gt;');
    expect(() => highlightCodeBlocks(empty)).not.toThrow();
  });

  it('does not modify inline code elements outside pre tags', () => {
    const html = '<p>Use <code>const x = 1</code> here.</p>';
    expect(highlightCodeBlocks(html)).toBe(html);
  });
});
