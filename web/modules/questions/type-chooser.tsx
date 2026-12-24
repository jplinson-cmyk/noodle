import { useState } from 'react'
import { useNavigate } from 'react-router'
import { choosableTypes, questionTypes } from '../../../shared/questions.ts'
import { Button, Icon, Modal, ModalButtons, ModalClose } from '../../ui/index.ts'

/** "Choose a question type", before the editor opens. create: the address of the editor, which gets &type=... Null: closed. */
export function TypeChooser({ create, onClose }: { create: string | null; onClose: () => void }) {
  const navigate = useNavigate()
  const [type, setType] = useState<(typeof choosableTypes)[number]>('single_choice')
  const add = () => create !== null && navigate(`${create}${create.includes('?') ? '&' : '?'}type=${type}`)
  return (
    <Modal size="lg" title="Choose a question type" open={create !== null} onOpenChange={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          add()
        }}
      >
        <div className="grid gap-4 md:grid-cols-2">
          <fieldset className="max-h-96 overflow-y-auto rounded-md border border-line p-1" aria-label="Question types">
            {choosableTypes.map((one) => (
              <div key={one}>
                {one === 'description' && <p className="px-3 pt-3 pb-1 text-sm font-semibold">Other</p>}
                <label className="flex min-h-10 cursor-pointer items-center gap-3 rounded-sm px-3 py-1.5 hover:bg-sunk-strong has-checked:bg-accent-soft">
                  <input
                    type="radio"
                    name="question-type"
                    className="choice"
                    aria-describedby={one === type ? 'about-type' : undefined}
                    checked={one === type}
                    onChange={() => setType(one)}
                    onDoubleClick={add}
                  />
                  <Icon name={questionTypes[one].icon} size={20} className="text-muted" />
                  {questionTypes[one].label}
                </label>
              </div>
            ))}
          </fieldset>
          <p id="about-type" className="rounded-md bg-sunk p-4">
            {questionTypes[type].summary}
          </p>
        </div>
        <ModalButtons>
          <ModalClose>
            <Button>Cancel</Button>
          </ModalClose>
          <Button type="submit" variant="primary">
            Add
          </Button>
        </ModalButtons>
      </form>
    </Modal>
  )
}
