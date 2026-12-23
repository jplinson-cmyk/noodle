<?php

namespace Tests\Feature\Teamwork;

use App\Enums\CourseRole;
use App\Groups\Groups;
use App\Livewire\Records\RecordForm;
use App\Livewire\Records\RecordList;
use App\Livewire\Records\RecordPage;
use App\Models\ActivityCompletion;
use App\Models\Group;
use App\Models\Record;
use App\Models\RecordValue;
use App\Models\User;
use App\Models\Wiki;
use App\Records\Records;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Livewire\Livewire;

class RecordEntriesTest extends RecordTestCase
{
    public function test_a_student_adds_an_entry_with_every_type_of_field_and_sees_it(): void
    {
        $activity = $this->database();
        $fields = [
            'text' => $this->field($activity, 'Name', required: true),
            'textarea' => $this->field($activity, 'Notes', 'textarea'),
            'number' => $this->field($activity, 'Weight', 'number'),
            'date' => $this->field($activity, 'Seen on', 'date'),
            'menu' => $this->field($activity, 'Place', 'menu', ['Wood', 'Lake']),
            'radio' => $this->field($activity, 'Sure', 'radio', ['Yes', 'No']),
            'multiselect' => $this->field($activity, 'Colours', 'multiselect', ['Red', 'Blue', 'Green']),
            'checkbox' => $this->field($activity, 'Sounds', 'checkbox', ['Song', 'Call']),
            'url' => $this->field($activity, 'More', 'url'),
            'picture' => $this->field($activity, 'Photo', 'picture', required: true),
            'file' => $this->field($activity, 'Sheet', 'file'),
            'location' => $this->field($activity, 'Where', 'location'),
        ];
        $answers = [
            'text' => 'Robin <b>', 'textarea' => 'Sings **loudly**', 'number' => '007.50', 'date' => '2026-03-31', 'menu' => 'Lake', 'radio' => 'Yes',
            'multiselect' => ['Green', 'Red'], 'checkbox' => ['Song'], 'url' => 'https://example.org/robin', 'location' => '51.50,-0.12',
        ];

        $this->actingAs($this->student)->get(route('records.create', $activity))->assertOk()->assertSee('Seen on');

        $form = Livewire::test(RecordForm::class, ['activity' => $activity]);
        foreach ($answers as $type => $answer) {
            $form->set('values.'.$this->key($fields[$type]), $answer);
        }
        $form->call('save')->assertHasErrors('uploads.'.$this->key($fields['picture']));
        $form->set('uploads.'.$this->key($fields['picture']), UploadedFile::fake()->image('robin.jpg'))
            ->set('uploads.'.$this->key($fields['file']), UploadedFile::fake()->createWithContent('count.txt', 'one two'))
            ->call('save')->assertHasNoErrors();

        $record = Record::sole();
        $form->assertRedirect(route('records.entry', [$activity, $record->id]));
        $stored = fn (string $type) => $record->values()->where('record_field_id', $fields[$type]->id)->value('value');
        $this->assertSame('7.5', $stored('number'));
        $this->assertSame('["Red","Green"]', $stored('multiselect'));
        $this->assertSame('51.5, -0.12', $stored('location'));
        $this->assertSame(['count.txt', 'robin.jpg'], $record->files()->reorder('name')->pluck('name')->all());

        foreach ([route('activities.show', $activity), route('records.entry', [$activity, $record->id]), route('records.single', $activity)] as $page) {
            $this->actingAs($this->classmate)->get($page)->assertOk()
                ->assertSee('Robin &lt;b&gt;', false)->assertSee('<strong>loudly</strong>', false)->assertSee('31 Mar 2026')
                ->assertSee('Red, Green')->assertSee('https://example.org/robin')->assertSee('count.txt')->assertSee('Photo: robin')->assertSee('mlat=51.5');
        }
    }

    public function test_wrong_answers_are_refused(): void
    {
        $activity = $this->database();
        $wrong = [
            [$this->field($activity, 'A', 'text', required: true), '   '],
            [$this->field($activity, 'B', 'number'), '1e400'],
            [$this->field($activity, 'C', 'date'), '31/03/2026'],
            [$this->field($activity, 'D', 'menu', ['x']), 'y'],
            [$this->field($activity, 'E', 'radio', ['x']), 'y'],
            [$this->field($activity, 'F', 'url'), 'javascript:alert(1)'],
            [$this->field($activity, 'G', 'location'), '91, 5'],
            [$this->field($activity, 'H', 'text'), ['not', 'text']],
        ];
        $several = $this->field($activity, 'I', 'checkbox', ['x']);
        $picture = $this->field($activity, 'J', 'picture');

        $form = Livewire::actingAs($this->student)->test(RecordForm::class, ['activity' => $activity])
            ->set('values.'.$this->key($several), ['x', 'z'])
            ->set('uploads.'.$this->key($picture), UploadedFile::fake()->createWithContent('page.txt', 'text'));

        foreach ($wrong as [$field, $answer]) {
            $form->set('values.'.$this->key($field), $answer);
        }

        $form->call('save')->assertHasErrors([
            ...array_map(fn (array $pair) => 'values.'.$this->key($pair[0]), $wrong),
            'values.'.$this->key($several).'.1',
            'uploads.'.$this->key($picture),
        ]);
        // A number box of the browser drops letters without a word, so nobody would see this message.
        $form->assertSee('Write B as a number')->assertDontSeeHtml('type="number"');
        $this->assertSame(0, Record::count());
    }

    public function test_the_form_can_save_and_start_another_entry(): void
    {
        $activity = $this->database(['max_entries' => 2]);
        $field = $this->field($activity, 'Name');
        $form = Livewire::actingAs($this->student)->test(RecordForm::class, ['activity' => $activity]);

        $form->set('values.'.$this->key($field), 'One')->call('save', true)->assertHasNoErrors()->assertNoRedirect()
            ->assertSet('values.'.$this->key($field), '')
            ->set('values.'.$this->key($field), 'Two')->call('save', true)->assertRedirect();

        $this->assertSame(['One', 'Two'], RecordValue::pluck('value')->all());
    }

    public function test_a_file_can_be_replaced_or_removed(): void
    {
        $activity = $this->database();
        $field = $this->field($activity, 'Sheet', 'file');
        $key = $this->key($field);
        $record = Records::save($activity->fresh(), $this->student, [], [$key => UploadedFile::fake()->createWithContent('old.txt', 'old')]);
        $form = fn () => Livewire::actingAs($this->student)->test(RecordForm::class, ['activity' => $activity->fresh(), 'entry' => $record->id]);

        $form()->assertSee('old.txt')->call('save')->assertHasNoErrors();
        $this->assertSame(['old.txt'], $record->files()->pluck('name')->all());

        $form()->set("uploads.{$key}", UploadedFile::fake()->createWithContent('new.txt', 'new'))->call('save')->assertHasNoErrors();
        $this->assertSame(['new.txt'], $record->files()->pluck('name')->all());

        $form()->set('cleared', [$key])->call('save')->assertHasNoErrors();
        $this->assertSame(0, $record->files()->count());
        $this->assertSame(0, $record->values()->count());
    }

    public function test_an_entry_waits_for_approval_when_the_teacher_wants_that(): void
    {
        $activity = $this->database(['needs_approval' => true]);
        $field = $this->field($activity, 'Name');
        $sheet = $this->field($activity, 'Sheet', 'file');
        $record = Records::save($activity->fresh(), $this->student, ["f{$field->id}" => 'Heron'], ["f{$sheet->id}" => UploadedFile::fake()->createWithContent('a.txt', 'a')]);
        $page = route('records.entry', [$activity, $record->id]);
        $file = route('files.show', $record->files()->sole());

        $this->actingAs($this->student)->get(route('activities.show', $activity))->assertSee('Heron')->assertSee('Waiting for approval');
        $this->actingAs($this->classmate)->get(route('activities.show', $activity))->assertOk()->assertDontSee('Heron');
        $this->get($page)->assertNotFound();
        $this->get($file)->assertNotFound();
        $this->actingAs($this->student)->get($file)->assertOk();

        Livewire::actingAs($this->student)->test(RecordList::class, ['activity' => $activity])->call('approve', $record->id, true)->assertForbidden();
        Livewire::actingAs($this->teacher)->test(RecordList::class, ['activity' => $activity])
            ->assertSee('Only entries that wait for approval (1)')->call('approve', $record->id, true)->assertDontSee('Waiting for approval');

        $this->actingAs($this->classmate)->get($page)->assertOk()->assertSee('Heron');
        $this->get($file)->assertOk();
        $this->actingAs($this->student)->get(route('records.edit', [$activity, $record->id]))->assertForbidden();
        Livewire::actingAs($this->student)->test(RecordList::class, ['activity' => $activity])->call('removeEntry', $record->id)->assertForbidden();

        $activity->recordSet->update(['edit_approved' => true]);
        Livewire::actingAs($this->student)->test(RecordForm::class, ['activity' => $activity->fresh(), 'entry' => $record->id])
            ->set('values.'.$this->key($field), 'Grey heron')->call('save')->assertHasNoErrors();
        $this->assertFalse($record->fresh()->is_approved);

        Livewire::actingAs($this->teacher)->test(RecordForm::class, ['activity' => $activity->fresh(), 'entry' => $record->id])->call('save');
        $this->assertFalse($record->fresh()->is_approved, 'A teacher who corrects an entry does not approve it by accident.');
        $this->assertTrue($this->entry($activity, $this->teacher)->is_approved);
    }

    public function test_people_change_only_their_own_entries_and_staff_change_all(): void
    {
        $activity = $this->database();
        $field = $this->field($activity, 'Name');
        $record = $this->entry($activity, $this->student, [$field->id => 'Wren']);
        $assistant = $this->member('Ann Assistant', CourseRole::Assistant);

        $this->actingAs($this->classmate)->get(route('records.edit', [$activity, $record->id]))->assertForbidden();
        Livewire::actingAs($this->classmate)->test(RecordList::class, ['activity' => $activity])->call('removeEntry', $record->id)->assertForbidden();
        Livewire::actingAs($this->classmate)->test(RecordPage::class, ['activity' => $activity, 'entry' => $record->id])->call('removeEntry')->assertForbidden();
        Livewire::actingAs($this->classmate)->test(RecordList::class, ['activity' => $activity])->set('selected', [$record->id])->call('deleteSelected')->assertForbidden();
        $this->actingAs(User::factory()->create())->get(route('records.entry', [$activity, $record->id]))->assertNotFound();

        $this->actingAs($assistant)->get(route('records.edit', [$activity, $record->id]))->assertOk();
        Livewire::actingAs($this->student)->test(RecordPage::class, ['activity' => $activity, 'entry' => $record->id])
            ->call('removeEntry')->assertRedirect(route('activities.show', $activity));
        $this->assertSoftDeleted($record);
        $this->actingAs($this->teacher)->get(route('records.entry', [$activity, $record->id]))->assertNotFound();
    }

    public function test_an_entry_of_another_database_is_not_found(): void
    {
        $here = $this->database();
        $there = $this->database();
        $record = $this->entry($there, $this->student);

        $this->actingAs($this->teacher)->get(route('records.entry', [$here, $record->id]))->assertNotFound();
        $this->get(route('records.edit', [$here, $record->id]))->assertNotFound();
        Livewire::test(RecordList::class, ['activity' => $here])->set('selected', [$record->id])->call('deleteSelected');
        $this->assertNotSoftDeleted($record);
        Livewire::test(RecordList::class, ['activity' => $here])->call('approve', $record->id, false)->assertNotFound();
        $this->get(route('records.fields', $this->activity('wiki', Wiki::class)))->assertNotFound();
    }

    public function test_staff_approve_and_delete_several_entries_at_once(): void
    {
        $activity = $this->database(['needs_approval' => true]);
        $this->field($activity, 'Name');
        $records = [$this->entry($activity, $this->student), $this->entry($activity, $this->classmate), $this->entry($activity, $this->classmate)];
        $list = Livewire::actingAs($this->teacher)->test(RecordList::class, ['activity' => $activity]);

        $list->set('selected', [(string) $records[0]->id, (string) $records[1]->id])->assertSee('2 entries selected')->call('approveSelected')->assertSet('selected', []);
        $this->assertSame([true, true, false], array_map(fn (Record $record) => $record->fresh()->is_approved, $records));

        $list->set('waiting', true)->assertSee('One entry.')->set('selected', [$records[2]->id])->call('deleteSelected');
        $this->assertSoftDeleted($records[2]);
    }

    public function test_the_limits_for_students_hold(): void
    {
        $activity = $this->database(['max_entries' => 2, 'entries_to_view' => 2]);
        $name = $this->field($activity, 'Name');
        $other = $this->entry($activity, $this->classmate, [$name->id => 'Owl']);
        $this->entry($activity, $this->student, [$name->id => 'Tit']);

        $this->actingAs($this->student)->get(route('activities.show', $activity))
            ->assertSee('Tit')->assertDontSee('Owl')->assertSee('Add one more entry to see the entries of others.');
        $this->get(route('records.entry', [$activity, $other->id]))->assertNotFound();

        $this->entry($activity, $this->student);
        $this->get(route('records.entry', [$activity, $other->id]))->assertOk();
        $this->get(route('activities.show', $activity))->assertSee('You have added the most entries allowed here.');
        $this->get(route('records.create', $activity))->assertForbidden();
        $this->actingAs($this->teacher)->get(route('records.create', $activity))->assertOk();
    }

    public function test_a_read_only_period_and_a_closing_date_stop_students(): void
    {
        $activity = $this->database(['read_only_from' => now()->subDay(), 'read_only_until' => now()->addDay()]);
        $this->field($activity, 'Name');
        $record = $this->entry($activity, $this->student);

        $this->actingAs($this->student)->get(route('activities.show', $activity))->assertOk()->assertSee('Entries can only be read at the moment.');
        $this->get(route('records.create', $activity))->assertForbidden();
        $this->get(route('records.edit', [$activity, $record->id]))->assertForbidden();
        $this->actingAs($this->teacher)->get(route('records.create', $activity))->assertOk();

        $this->travel(2)->days();
        $this->actingAs($this->student)->get(route('records.create', $activity))->assertOk();
        $activity->update(['closes_at' => now()->subHour()]);
        $this->get(route('records.create', $activity))->assertForbidden();
    }

    public function test_separate_groups_see_only_their_own_entries(): void
    {
        $activity = $this->database([], ['group_mode' => 'separate']);
        $name = $this->field($activity, 'Name');
        [$owls, $foxes] = [Group::factory()->for($this->course)->create(['name' => 'Owls']), Group::factory()->for($this->course)->create(['name' => 'Foxes'])];
        Groups::add($owls, [$this->student->id]);
        Groups::add($foxes, [$this->classmate->id]);
        $loner = $this->member('Lea Loner');

        Livewire::actingAs($this->student->fresh())->test(RecordForm::class, ['activity' => $activity])
            ->set('values.'.$this->key($name), 'Barn owl')->call('save')->assertHasNoErrors();
        $record = Record::sole();
        $this->assertSame($owls->id, $record->group_id);
        $this->entry($activity, $this->teacher, [$name->id => 'For all']);

        $this->actingAs($this->classmate->fresh())->get(route('activities.show', $activity))->assertSee('For all')->assertDontSee('Barn owl');
        $this->get(route('records.entry', [$activity, $record->id]))->assertNotFound();
        Livewire::test(RecordForm::class, ['activity' => $activity])->set('group', (string) $owls->id)->call('save')->assertHasErrors('group');
        $this->actingAs($loner)->get(route('activities.show', $activity))->assertSee('You are not in a group, so you cannot add entries.');
        $this->get(route('records.create', $activity))->assertForbidden();

        Livewire::actingAs($this->teacher)->test(RecordList::class, ['activity' => $activity])
            ->assertSee('Barn owl')->set('group', (string) $foxes->id)->assertDontSee('Barn owl')->assertSee('For all');

        $this->assertFalse(Groups::delete($owls), 'A group with entries stays, so its entries never open to everyone.');
        Records::remove($record);
        $this->assertTrue(Groups::delete($owls));
    }

    public function test_comments_follow_the_setting_and_belong_to_their_author(): void
    {
        $activity = $this->database(['allows_comments' => true]);
        $this->field($activity, 'Name');
        $record = $this->entry($activity, $this->student);
        $page = fn (User $user) => Livewire::actingAs($user)->test(RecordPage::class, ['activity' => $activity->fresh(), 'entry' => $record->id]);

        $page($this->classmate)->set('comment', ' ')->call('postComment')->assertHasErrors('comment')
            ->set('comment', 'Nice **find**')->call('postComment')->assertHasNoErrors()->assertSee('<strong>find</strong>', false);
        $comment = $record->comments()->sole();
        $page($this->student)->call('removeComment', $comment->id)->assertForbidden();
        $page($this->classmate)->call('removeComment', $comment->id)->assertOk();
        $page($this->student)->set('comment', 'Mine')->call('postComment');
        $page($this->teacher)->call('removeComment', $record->comments()->sole()->id)->assertOk();
        $this->assertSame(0, $record->comments()->count());

        $activity->recordSet->update(['allows_comments' => false]);
        $page($this->student)->set('comment', 'Late')->call('postComment')->assertForbidden();
    }

    public function test_enough_entries_complete_the_activity_and_deleting_one_undoes_it(): void
    {
        $activity = $this->database(['entries_to_complete' => 2], ['completion_rule' => 'submitted']);
        $done = fn () => ActivityCompletion::where('activity_id', $activity->id)->where('user_id', $this->student->id)->exists();

        $this->entry($activity, $this->student);
        $this->assertFalse($done());
        $second = $this->entry($activity, $this->student);
        $this->assertTrue($done());
        Records::remove($second);
        $this->assertFalse($done());
    }

    public function test_the_hint_about_completion_follows_the_completion_rule(): void
    {
        $hint = 'to complete this activity';
        $manual = $this->database(['entries_to_complete' => 3], ['completion_rule' => 'manual']);
        $counted = $this->database([], ['completion_rule' => 'submitted']);
        $this->field($manual, 'Name');
        $this->field($counted, 'Name');

        $this->actingAs($this->student)->get(route('activities.show', $manual))->assertOk()->assertDontSee($hint);
        $this->get(route('activities.show', $counted))->assertSee("Add one more entry {$hint}.");
        $this->entry($counted, $this->student);
        $this->get(route('activities.show', $counted))->assertOk()->assertDontSee($hint);
        $this->actingAs($this->teacher)->get(route('activities.show', $counted))->assertDontSee($hint);
    }

    public function test_signs_with_a_meaning_in_the_database_are_searched_as_they_are(): void
    {
        $activity = $this->database();
        $name = $this->field($activity, 'Name');
        $kinds = $this->field($activity, 'Kinds', 'checkbox', ['The "best" one', 'a_b', 'axb', 'C:\\dir!']);
        $this->entry($activity, $this->student, [$name->id => 'Grew 50% here', $kinds->id => ['The "best" one', 'a_b']]);
        $this->entry($activity, $this->classmate, [$name->id => 'Weighs 500 grams', $kinds->id => ['axb', 'C:\\dir!']]);
        $list = fn (string $property, string $find) => Livewire::actingAs($this->student)
            ->test(RecordList::class, ['activity' => $activity->fresh()])->set($property, $find);
        $kind = 'filters.'.$this->key($kinds);

        foreach ([[$kind, 'a_b'], [$kind, 'The "best" one'], ['search', '50%'], ['filters.'.$this->key($name), '50%']] as [$property, $find]) {
            $list($property, $find)->assertSee('Grew')->assertDontSee('Weighs');
        }

        $list($kind, 'C:\\dir!')->assertSee('Weighs')->assertDontSee('Grew');
        $list('search', '_')->assertSee('Grew')->assertDontSee('Weighs');
    }

    public function test_entries_can_be_searched_and_sorted(): void
    {
        $activity = $this->database();
        $name = $this->field($activity, 'Name');
        $weight = $this->field($activity, 'Weight', 'number');
        $colours = $this->field($activity, 'Colours', 'checkbox', ['Red', 'Dark red']);
        $sheet = $this->field($activity, 'Sheet', 'file');
        $this->entry($activity, $this->student, [$name->id => 'Swan', $weight->id => '9', $colours->id => ['Dark red']]);
        $this->entry($activity, $this->classmate, [$name->id => 'eagle', $weight->id => '-5']);
        $this->entry($activity, $this->classmate, [$name->id => 'Duck', $weight->id => '10', $colours->id => ['Red']]);
        $list = fn () => Livewire::actingAs($this->student)->test(RecordList::class, ['activity' => $activity->fresh()]);

        $list()->assertSeeInOrder(['Swan', 'eagle', 'Duck']);
        $list()->set('sort', (string) $weight->id)->assertSeeInOrder(['eagle', 'Swan', 'Duck'])->set('order', 'desc')->assertSeeInOrder(['Duck', 'Swan', 'eagle']);
        $list()->set('sort', (string) $name->id)->assertSeeInOrder(['Duck', 'eagle', 'Swan']);
        $list()->set('sort', 'author')->assertSeeInOrder(['Swan', 'eagle', 'Duck']);
        $list()->set('sort', (string) $sheet->id)->assertOk();
        $list()->set('sort', '1 desc; drop')->assertOk();

        $list()->set('search', 'WAN')->assertSee('Swan')->assertDontSee('eagle')->call('clearSearch')->assertSee('eagle');
        $list()->set('search', 'ben sec')->assertSee('Duck')->assertDontSee('Swan');
        $list()->set('filters.'.$this->key($colours), 'Red')->assertSee('Duck')->assertDontSee('Swan');
        $list()->set('filters.'.$this->key($weight), '9.0')->assertSee('Swan')->assertDontSee('Duck');
        $list()->set('search', 'zebra')->assertSee('No entry matches your search');
        $list()->set('filters', ['f1' => ['x'], 'other' => 'y'])->assertOk();
    }

    public function test_a_long_list_does_not_ask_the_database_for_each_entry(): void
    {
        $activity = $this->database(['needs_approval' => true, 'allows_comments' => true], ['group_mode' => 'visible']);
        $name = $this->field($activity, 'Name');
        $count = function () use ($activity): int {
            DB::flushQueryLog();
            DB::enableQueryLog();
            Livewire::actingAs($this->teacher->fresh())->test(RecordList::class, ['activity' => $activity->fresh()])->assertOk();

            return count(DB::getQueryLog());
        };

        $this->entry($activity, $this->student, [$name->id => 'One']);
        $one = $count();
        foreach (range(1, 8) as $number) {
            $this->entry($activity, $this->member("Person {$number}"), [$name->id => "Bird {$number}"]);
        }

        $this->assertLessThanOrEqual($one, $count());
    }
}
