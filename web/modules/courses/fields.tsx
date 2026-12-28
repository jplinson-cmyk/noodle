import type { ReactNode } from 'react'
import { groupModeLabels } from '../../../shared/course.ts'
import { type CourseForm, courseFormats, courseLayouts, uploadSizes } from '../../../shared/courses.ts'
import type { Answer } from '../../app/api.ts'
import { type BoundForm, Button, DateTimeField, FileField, FormSection, Input, MarkdownField, Select } from '../../ui/index.ts'
import { YesNo } from './parts.tsx'

type Known = Answer['courses']['form']

/** The settings of a course. known: what an existing one has, such as its activities; a new one has nothing yet. */
export function CourseFields({
  form: around,
  categories,
  siteMb,
  known,
  onRemoveCover,
}: {
  form: BoundForm
  categories: Known['categories']
  siteMb: number
  known?: Known
  onRemoveCover?: () => void
}) {
  const form = around as BoundForm<CourseForm>
  return (
    <>
      <FormSection title="General" open>
        <Input label="Course full name" maxLength={200} required {...form.field('title')} />
        <Input
          label="Course short name"
          description="Shown in lists and above each page, such as BIO-101. Every course has its own."
          maxLength={50}
          required
          {...form.field('code')}
        />
        {known && known.place !== null ? (
          <Input label="Course category" description="A site manager can move the course to another category." disabled value={known.place} />
        ) : (
          <Select label="Course category" required options={categories} empty="Choose a category" {...form.field('category_id')} />
        )}
        <YesNo label="Course visibility" description="Hidden courses are seen only by their teachers and site managers." words={['Show', 'Hide']} {...form.field('is_published')} />
        <DateTimeField label="Course start date" description="Students can open the course from this moment." {...form.field('starts_at')} />
        <DateTimeField label="Course end date" description="Afterwards students can read it but not hand in work. Leave empty for no end." {...form.field('ends_at')} />
        <Input label="Course ID number" description="Only for matching with other systems." maxLength={100} {...form.field('id_number')} />
      </FormSection>

      <FormSection title="Description">
        <MarkdownField label="Course summary" {...form.field('summary')} />
        {known && (
          <>
            {known.cover && (
              <div className="flex flex-wrap items-end gap-3">
                <img src={known.cover} alt="The cover of the course now" className="aspect-video w-full max-w-xs rounded-md object-cover" />
                <Button size="sm" onClick={onRemoveCover}>
                  Remove image
                </Button>
              </div>
            )}
            <FileField label="Course image" description="A JPG, PNG or WebP image. It is saved with the form." accept="image/jpeg,image/png,image/webp" {...form.field('cover')} />
          </>
        )}
      </FormSection>

      <FormSection title="Course format">
        <Select label="Format" description="Changing it never moves or deletes anything." options={courseFormats} {...form.field('format')} />
        {form.values.format === 'single' ? (
          <SingleActivity known={known}>
            <Select
              label="Activity"
              description="Opens instead of the course page. Teachers still see every section in edit mode."
              required={Boolean(known?.activities.length)}
              options={known?.activities}
              empty="Choose..."
              {...form.field('activity_id')}
            />
          </SingleActivity>
        ) : (
          <>
            {!known && <Input label="Number of sections" type="number" min={0} max={52} required inputClass="max-w-32" {...form.field('sections')} />}
            <Select label="Course layout" options={courseLayouts} {...form.field('layout')} />
          </>
        )}
      </FormSection>

      <FormSection title="Appearance">
        <YesNo label="Show gradebook to students" {...form.field('show_grades')} />
        <YesNo label="Show activity dates" {...form.field('show_dates')} />
        <YesNo label="Show activity completion conditions" {...form.field('show_completion_conditions')} />
      </FormSection>

      <FormSection title="Files and uploads">
        <Select
          label="Maximum upload size"
          empty={`Site upload limit (${siteMb} MB)`}
          options={uploadSizes(siteMb).map((size) => ({ value: size, label: `${size} MB` }))}
          {...form.field('max_upload_mb')}
        />
      </FormSection>

      <FormSection title="Completion tracking">
        <YesNo label="Enable completion tracking" {...form.field('completion_enabled')} />
      </FormSection>

      <FormSection title="Groups">
        <Select label="Group mode" options={groupModeLabels} {...form.field('group_mode')} />
        <YesNo label="Force group mode" description="Every activity then uses the mode above." {...form.field('group_mode_forced')} />
        {known && <Select label="Default grouping" options={known.groupings} empty="None" {...form.field('default_grouping_id')} />}
      </FormSection>
    </>
  )
}

const SingleActivity = ({ known, children }: { known?: Known; children: ReactNode }) =>
  known ? children : <p className="text-muted">Add the activity after you create the course, then choose it here.</p>
