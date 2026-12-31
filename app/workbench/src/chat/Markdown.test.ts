import {describe, expect, it} from 'vitest';
import {renderMarkdownHtml} from './Markdown';

describe('chat Markdown dollar delimiters', () => {
  it('keeps a quoted price and a dollar unit label as prose', () => {
    const rendered = renderMarkdownHtml(
      '- Amounts are written "$5,000", with "Placement Volume ($)" as the label.',
    );
    expect(rendered).toContain('$5,000');
    expect(rendered).toContain('($)');
    expect(rendered).not.toContain('class="katex"');
  });

  it('renders equations alongside currency and dollar unit labels', () => {
    const rendered = renderMarkdownHtml(String.raw`"Cost ($)" is “$12.50”, and if $2 + 2 = 4$ then \(x^2\) is defined.

$$y^2$$`);
    expect(rendered).toContain('($)');
    expect(rendered).toContain('$12.50');
    expect(rendered.match(/class="katex"/g)).toHaveLength(3);
    expect(rendered).toContain('class="katex-display"');
  });

  it('keeps a price literal before an equation in parentheses or a link', () => {
    const rendered = renderMarkdownHtml('Pay $5,000 and use ($x^2$) or pay $5 and see [$y$](https://example.test).');
    expect(rendered).toContain('Pay $5,000 and use (');
    expect(rendered).toContain('or pay $5 and see <a ');
    expect(rendered.match(/class="katex"/g)).toHaveLength(2);
  });

  it('treats quoted prices and unit labels as literal dollar signs independently', () => {
    expect(renderMarkdownHtml('“$2.50”/unit:$x$')).toContain('$2.50');
    expect(renderMarkdownHtml('Total $5,000 in Cost ($)')).not.toContain('class="katex"');
    expect(renderMarkdownHtml('A quoted equation "$2$".')).toContain('class="katex"');
    expect(renderMarkdownHtml('Symbols $[$, $]$.').match(/class="katex"/g)).toHaveLength(2);
    expect(renderMarkdownHtml('Unit ($) followed by $x$')).toContain('class="katex"');
  });
});
