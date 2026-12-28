import type { TextBlock } from '../../../../shared/home.ts'
import { Block, Markdown } from '../../../ui/index.ts'

/** A note to yourself. */
export default function Text({ config }: { config: Record<string, unknown> }) {
  const { title, body } = config as TextBlock
  return <Block title={title || 'Text'}>{body.trim() ? <Markdown text={body} /> : <p className="text-muted">Empty. Choose Configure to write something here.</p>}</Block>
}
