import { useQuery } from '@tanstack/react-query'
import { trpc } from '../../../app/api.ts'
import { Block, FileList, Load, TextLink } from '../../../ui/index.ts'

export default function Files() {
  return (
    <Block title="Private files">
      <Load query={useQuery(trpc.home.latestFiles.queryOptions())} empty={<p className="text-muted">No files yet</p>}>
        {(files) => <FileList files={files} />}
      </Load>
      <p className="mt-3 text-sm">
        <TextLink to="/user/files">Manage private files</TextLink>
      </p>
    </Block>
  )
}
