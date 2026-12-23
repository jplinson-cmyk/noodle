<?php

namespace Tests\Feature\Teamwork;

use App\Activities\ActivityTypes;
use App\Enums\CourseRole;
use App\Livewire\Records\FieldEditor;
use App\Livewire\Records\PresetPicker;
use App\Livewire\Records\RecordImport;
use App\Livewire\Records\RecordList;
use App\Livewire\Records\TemplateEditor;
use App\Models\Activity;
use App\Models\Group;
use App\Models\Record;
use App\Models\RecordField;
use App\Models\RecordSet;
use App\Models\RecordValue;
use App\Records\Presets;
use App\Records\Records;
use App\Records\Templates;
use Illuminate\Http\UploadedFile;
use Illuminate\Validation\ValidationException;
use Livewire\Livewire;

class RecordSetupTest extends RecordTestCase
{
    public function test_the_settings_are_saved_and_read_back(): void
    {
        $type = ActivityTypes::get('database');
        $activity = Activity::factory()->for($this->course)->create(['type' => 'database']);
        $this->actingAs($this->teacher);
        $settings = [
            'needs_approval' => true, 'edit_approved' => true, 'allows_comments' => true, 'entries_to_complete' => 2,
            'entries_to_view' => 1, 'max_entries' => 3, 'read_only_from' => '2027-01-01T10:00', 'read_only_until' => '2027-02-01T10:00',
        ];

        $type->save($activity, $settings);
        $this->assertEquals($settings, $type->load($activity->fresh()));

        foreach ([['read_only_until' => '2026-12-31T10:00'], ['max_entries' => 1]] as $wrong) {
            try {
                $type->save($activity, $wrong + $settings);
                $this->fail('A setting that cannot work was saved.');
            } catch (ValidationException) {
                $this->assertSame(3, $activity->fresh()->recordSet->max_entries);
            }
        }

        $this->get(route('activities.edit', $activity))->assertOk()->assertSee('Require approval')->assertSee('Maximum number of entries')
            ->assertSee('students can no longer change or delete their entry once it is approved');
        $this->get(route('activities.create', [$this->course, $activity->section_id, 'database']))->assertOk()->assertSee('Entries required before viewing');
    }

    public function test_a_new_database_points_the_teacher_to_its_fields(): void
    {
        $activity = $this->database();

        $this->actingAs($this->teacher)->get(route('activities.show', $activity))->assertOk()
            ->assertSee('This database has no fields yet')->assertSee(route('records.presets', $activity));
        $this->actingAs($this->student)->get(route('activities.show', $activity))->assertOk()
            ->assertSee('Your teacher is still setting it up.')->assertDontSee(route('records.presets', $activity));
    }

    public function test_only_teachers_reach_the_set_up_pages(): void
    {
        $activity = $this->database();
        $assistant = $this->member('Ann Assistant', CourseRole::Assistant);

        foreach (['records.fields', 'records.templates', 'records.presets'] as $page) {
            $this->actingAs($this->teacher)->get(route($page, $activity))->assertOk();
            $this->actingAs($assistant)->get(route($page, $activity))->assertForbidden();
            $this->actingAs($this->student)->get(route($page, $activity))->assertForbidden();
        }

        foreach (['records.import', 'records.export'] as $page) {
            $this->actingAs($assistant)->get(route($page, $activity))->assertOk();
            $this->actingAs($this->student)->get(route($page, $activity))->assertForbidden();
        }
    }

    public function test_a_teacher_adds_changes_moves_and_deletes_fields(): void
    {
        $activity = $this->database(['list_template' => 'See [[title]]']);
        $editor = Livewire::actingAs($this->teacher)->test(FieldEditor::class, ['activity' => $activity]);

        $editor->call('addField', 'text')->set('name', 'Title')->set('is_required', true)->call('saveField')->assertHasNoErrors();
        $editor->call('addField', 'menu')->set('name', 'title')->set('choices', "Wood\n\n Lake ")->call('saveField')->assertHasErrors('name')
            ->set('name', 'Place')->call('saveField')->assertHasNoErrors();
        $editor->call('addField', 'radio')->set('name', 'Sure')->call('saveField')->assertHasErrors('choices')
            ->set('choices', "Yes\nyes")->call('saveField')->assertHasErrors('choices');
        $editor->call('addField', 'secret')->assertNotFound();

        [$title, $place] = RecordField::orderBy('position')->get()->all();
        $this->assertTrue($title->is_required);
        $this->assertSame(['Wood', 'Lake'], $place->choices);

        $editor = Livewire::test(FieldEditor::class, ['activity' => $activity->fresh()]);
        $editor->call('editField', $title->id)->assertSet('name', 'Title')->set('name', 'Heading')->call('saveField')->assertHasNoErrors();
        $this->assertSame('See [[Heading]]', $activity->fresh()->recordSet->list_template);

        $editor->call('moveField', $place->id, -1);
        $this->assertSame(['Place', 'Heading'], $activity->fresh()->recordSet->fields->pluck('name')->all());

        $editor->set('sort_by', (string) $place->id)->set('sort_order', 'desc')->call('saveSorting')->assertHasNoErrors();
        Livewire::test(RecordList::class, ['activity' => $activity->fresh()])->assertSet('sort', (string) $place->id)->assertSet('order', 'desc');
        $editor->call('removeField', $place->id)->assertSet('sort_by', 'added');
        $this->assertSame('added', $activity->fresh()->recordSet->sort_by);
        $editor->set('sort_by', (string) $place->id)->call('saveSorting')->assertHasErrors('sort_by');

        $foreign = $this->field($this->database(), 'Foreign');
        $editor->call('editField', $foreign->id)->assertNotFound();
    }

    public function test_a_template_arranges_the_answers_safely(): void
    {
        $activity = $this->database();
        $name = $this->field($activity, 'My_name');
        $text = $this->field($activity, 'Notes', 'textarea');
        $this->entry($activity, $this->student, [$name->id => 'x onmouseover=alert(1) <script>', $text->id => '- item']);

        Livewire::actingAs($this->teacher)->test(TemplateEditor::class, ['activity' => $activity])
            ->call('insertExample')->assertSet('list_template', "**My\\_name**  \n[[My_name]]\n\n**Notes**  \n[[Notes]]")
            ->set('list_template', "## Bird [[my_name]] by ##author##\n\n[[Notes]] [[Unknown]]\n\n[trap](/[[My_name]] \"[[My_name]]\") <img src=x onerror=alert(1)>")
            ->set('single_template', '  ')
            ->call('save')->assertHasNoErrors();

        $this->assertNull($activity->fresh()->recordSet->single_template);
        $html = Livewire::actingAs($this->classmate)->test(RecordList::class, ['activity' => $activity->fresh()])
            ->assertSee('by Ada First')->assertSee('<li>item</li>', false)->assertSee('[[Unknown]]')->html();
        $this->assertStringContainsString('x onmouseover=alert(1) &lt;script&gt;', $html);
        $this->assertDoesNotMatchRegularExpression('/<[^>]*onmouseover|<img src=x|<script>/', $html);

        $record = $activity->fresh()->recordSet->records()->sole();
        $this->assertStringContainsString('</span>, seen', (string) Templates::render('[[My_name]], seen', $activity->fresh()->recordSet->fields, $record));
    }

    public function test_a_preset_file_brings_no_zero_bytes(): void
    {
        $preset = Presets::fromJson('{"format":"noodle-database-1","fields":[{"type":"text","name":"Ab\\u0000cd"}]}');

        $this->assertSame('Abcd', $preset['fields'][0]['name']);
    }

    public function test_presets_add_fields_and_travel_between_databases(): void
    {
        $from = $this->database();
        $this->field($from, 'title');

        Livewire::actingAs($this->teacher)->test(PresetPicker::class, ['activity' => $from])
            ->assertSee('Picture gallery')->call('applyReady', 'nothing')->assertNotFound();
        foreach (array_keys(Presets::ready()) as $key) {
            Livewire::test(PresetPicker::class, ['activity' => $this->database()])->call('applyReady', $key)->assertHasNoErrors()->assertRedirect();
        }
        Livewire::test(PresetPicker::class, ['activity' => $from])->call('applyReady', 'gallery')->assertRedirect(route('records.fields', $from));
        $names = ['title', 'Picture', 'About this picture'];
        $this->assertSame($names, $from->fresh()->recordSet->fields->pluck('name')->all());

        $from->fresh()->recordSet->update(['single_template' => '# [[title]]']);
        Livewire::test(PresetPicker::class, ['activity' => $from->fresh()])->call('saveToFile')->assertFileDownloaded('birds-preset.json');

        $to = $this->database();
        $apply = fn (string $json) => Livewire::test(PresetPicker::class, ['activity' => $to])
            ->set('preset', UploadedFile::fake()->createWithContent('preset.json', $json))->call('applyFile');
        $replaces = 'Templates in the file replace yours.';
        $this->get(route('records.presets', $to))->assertOk()->assertDontSee($replaces);
        $apply(Presets::toJson($from->fresh()))->assertHasNoErrors()->assertRedirect();
        $this->get(route('records.presets', $to))->assertSee($replaces);
        $this->assertSame($names, $to->fresh()->recordSet->fields->pluck('name')->all());
        $this->assertSame('# [[title]]', $to->fresh()->recordSet->single_template);

        $apply('not json')->assertHasErrors('preset');
        $apply('{"format":"noodle-database-1","fields":[{"type":"evil","name":"x"}]}')->assertHasErrors('preset');
        $apply('{"format":"noodle-database-1","fields":[{"type":"menu","name":"x","choices":[["a"]]}]}')->assertHasErrors('preset');
        $this->assertCount(3, $to->fresh()->recordSet->fields);
    }

    public function test_entries_go_out_as_csv_and_come_back_in(): void
    {
        $activity = $this->database(['needs_approval' => true]);
        $name = $this->field($activity, 'Name', required: true);
        $weight = $this->field($activity, 'Weight', 'number');
        $colours = $this->field($activity, 'Colours', 'checkbox', ['Red', 'Blue']);
        $this->entry($activity, $this->student, [$name->id => '=HYPERLINK("x"), "quoted"', $weight->id => '-5', $colours->id => ['Red', 'Blue']]);

        $csv = $this->actingAs($this->teacher)->get(route('records.export', $activity))->assertOk()->assertDownload('birds-entries.csv')->streamedContent();
        $this->assertStringContainsString('"\'=HYPERLINK(""x""), ""quoted""",-5,"Red | Blue","Ada First"', $csv);

        $import = fn (string $text) => Livewire::actingAs($this->teacher)->test(RecordImport::class, ['activity' => $activity->fresh()])
            ->set('csv', UploadedFile::fake()->createWithContent('birds.csv', $text))->call('importRows');

        $import($csv)->assertHasNoErrors()->assertRedirect(route('activities.show', $activity));
        $copy = Record::latest('id')->first();
        $this->assertTrue($copy->is_approved);
        $this->assertSame($this->teacher->id, $copy->user_id);
        $this->assertSame(
            Record::oldest('id')->first()->values()->orderBy('record_field_id')->pluck('value')->all(),
            $copy->values()->orderBy('record_field_id')->pluck('value')->all(),
        );

        $import("name;weight\nSwan;9\n\nDuck;heavy\n;3\n")->assertHasErrors('csv')->assertSee('Row 4:')->assertSee('Row 5:');
        $import("Weight\n3\n")->assertHasErrors('csv')->assertSee('The file has no column "Name"');
        $import('')->assertHasErrors('csv');
        $this->assertSame(2, Record::count());

        Livewire::actingAs($this->student)->test(RecordImport::class, ['activity' => $activity->fresh()])->assertForbidden();
    }

    public function test_an_import_can_go_to_one_group_and_warns_about_required_files(): void
    {
        $activity = $this->database([], ['group_mode' => 'separate']);
        $this->field($activity, 'Name');
        $photo = $this->field($activity, 'Photo', 'picture');
        $owls = Group::factory()->for($this->course)->create(['name' => 'Owls']);
        $foreign = Group::factory()->create();
        $import = fn (string $group) => Livewire::actingAs($this->teacher)->test(RecordImport::class, ['activity' => $activity->fresh()])
            ->set('csv', UploadedFile::fake()->createWithContent('birds.csv', "Name\nSwan\n"))->set('group', $group)->call('importRows');

        $this->actingAs($this->teacher)->get(route('records.import', $activity))->assertOk()->assertSee('Owls')->assertDontSee('These required fields stay empty');
        $photo->update(['is_required' => true]);
        $this->get(route('records.import', $activity))->assertSee('These required fields stay empty: Photo.');

        $import((string) $foreign->id)->assertHasErrors('group');
        $this->assertSame(0, Record::count());
        $import((string) $owls->id)->assertHasNoErrors();
        $import('')->assertHasNoErrors();
        $this->assertSame([$owls->id, null], Record::orderBy('id')->pluck('group_id')->all());
    }

    public function test_a_copy_has_the_fields_but_no_entries_and_a_reset_deletes_people_s_work(): void
    {
        $type = ActivityTypes::get('database');
        $activity = $this->database(['needs_approval' => true, 'allows_comments' => true, 'list_template' => '[[Name]]']);
        $name = $this->field($activity, 'Name');
        $sheet = $this->field($activity, 'Sheet', 'file');
        $activity->recordSet->update(['sort_by' => (string) $name->id]);
        $record = Records::save($activity->fresh(), $this->student, ["f{$name->id}" => 'Wren'], ["f{$sheet->id}" => UploadedFile::fake()->createWithContent('a.txt', 'a')]);
        Records::comment($record, $this->teacher, 'Good');
        Records::remove($this->entry($activity, $this->classmate));

        $copy = Activity::factory()->for($this->course)->create(['type' => 'database']);
        $type->duplicate($activity->fresh(), $copy);
        $set = RecordSet::find($copy->id);
        $this->assertTrue($set->needs_approval);
        $this->assertSame(['Name', 'Sheet'], $set->fields->pluck('name')->all());
        $this->assertSame((string) $set->fields->first()->id, $set->sort_by);
        $this->assertSame(0, $set->records()->count());

        $this->assertSame([$this->student->id], $type->submitters($activity->fresh()));
        $type->reset($activity->fresh());
        $this->assertSame([0, 0, 0], [Record::withTrashed()->count(), RecordValue::count(), $record->files()->count()]);
        $this->assertCount(2, $activity->fresh()->recordSet->fields);
    }
}
