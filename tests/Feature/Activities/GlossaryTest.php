<?php

namespace Tests\Feature\Activities;

use App\Activities\ActivityTypes;
use App\Enums\CourseRole;
use App\Glossary\AutoLink;
use App\Glossary\Entries;
use App\Livewire\Glossary\EntryForm;
use App\Livewire\Glossary\GlossaryHome;
use App\Livewire\Glossary\ImportEntries;
use App\Livewire\Glossary\ManageCategories;
use App\Livewire\Glossary\ShowEntry;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\Course;
use App\Models\File;
use App\Models\GlossaryComment;
use App\Models\GlossaryEntry;
use App\Models\User;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Once;
use Livewire\Livewire;

class GlossaryTest extends ActivitiesTestCase
{
    /** @param  array<string, mixed>  $values */
    private function entry(Activity $activity, string $concept, ?User $by = null, array $values = []): GlossaryEntry
    {
        return Entries::save($activity, $by ?? $this->teacher, null, $values + [
            'concept' => $concept, 'definition' => "Meaning of {$concept}", 'aliases' => [], 'categories' => [],
            'is_linked' => false, 'is_case_sensitive' => false, 'is_whole_word' => true,
        ]);
    }

    public function test_settings_round_trip_and_a_copy_keeps_categories_but_no_entries(): void
    {
        $type = ActivityTypes::get('glossary');
        $activity = $this->activity('glossary', ['per_page' => 25, 'display_format' => 'faq']);
        $this->assertEquals(['per_page' => 25, 'display_format' => 'faq'] + $type->defaults(), $type->load($activity));
        $activity->glossary->categories()->create(['name' => 'Fish']);
        $this->entry($activity, 'Reef');

        $copy = Activity::factory()->for($this->course)->create(['type' => 'glossary']);
        $type->duplicate($activity, $copy);
        $this->assertSame('Fish', $copy->glossary->categories->sole()->name);
        $this->assertSame(0, $copy->glossary->entries()->count());

        $this->actingAs($this->teacher)->get(route('activities.create', [$this->course, $activity->section_id, 'glossary']))
            ->assertOk()->assertSee(['Approve entries by default', 'Display format']);
    }

    public function test_a_student_adds_an_entry_with_everything_on_it(): void
    {
        Storage::fake('local');
        $activity = $this->activity('glossary', ['display_format' => 'full_author'], ['completion_rule' => 'submitted']);
        $category = $activity->glossary->categories()->create(['name' => 'Animals']);
        $foreign = $this->activity('glossary')->glossary->categories()->create(['name' => 'Foreign']);

        $this->actingAs($this->student)->get(route('glossary.create', $activity))->assertOk()->assertSee(['Concept', 'Animals'])->assertDontSee('Foreign');
        Livewire::test(EntryForm::class, ['activity' => $activity])
            ->call('save')->assertHasErrors(['concept', 'definition'])
            ->set('concept', '  Blue   whale ')->set('definition', 'The **largest** animal. <script>alert(1)</script>')
            ->set('aliases', "Balaenoptera\n\n balaenoptera \nBig whale")
            ->set('categories', [(string) $foreign->id])->call('save')->assertHasErrors('categories.0')
            ->set('categories', [(string) $category->id])
            ->set('uploads', [UploadedFile::fake()->create('virus.exe', 10)])->assertHasErrors('uploads.0')->assertSet('uploads', [])
            ->set('uploads', [UploadedFile::fake()->createWithContent('notes.txt', 'Whale notes')])
            ->call('save')->assertHasNoErrors();

        $entry = GlossaryEntry::sole();
        $this->assertSame('Blue whale', $entry->concept);
        $this->assertSame(['Balaenoptera', 'Big whale'], $entry->aliases->pluck('name')->all());
        $this->assertSame(['Animals'], $entry->categories->pluck('name')->all());
        $this->assertTrue($entry->is_approved);
        $this->assertTrue(ActivityCompletion::where('user_id', $this->student->id)->exists());

        $this->get(route('activities.show', $activity))->assertOk()
            ->assertSee(['Blue whale', $this->student->name, 'notes.txt', 'Balaenoptera, Big whale'])
            ->assertSeeHtml('<strong>largest</strong>')->assertDontSeeHtml('<script>alert(1)');
        $this->get(route('glossary.entry', [$activity, $entry->id]))->assertOk()->assertSee('Blue whale');
        $this->actingAs($this->member())->get(route('files.show', File::sole()))->assertOk();
    }

    public function test_an_entry_waits_for_approval(): void
    {
        Storage::fake('local');
        $activity = $this->activity('glossary', ['approves_by_default' => false, 'always_editable' => false]);
        $entry = $this->entry($activity, 'Plankton', $this->student);
        $file = File::factory()->create(['attachable_type' => 'glossary_entry', 'attachable_id' => $entry->id, 'collection' => 'work']);
        $classmate = $this->member();

        $this->assertFalse($entry->is_approved);
        $this->actingAs($this->student)->get(route('activities.show', $activity))->assertSee(['Plankton', 'Waiting for approval'])->assertDontSee('Pending approval');
        $this->actingAs($classmate)->get(route('activities.show', $activity))->assertDontSee('Plankton');
        $this->get(route('glossary.entry', [$activity, $entry->id]))->assertNotFound();
        $this->get(route('files.show', $file))->assertNotFound();
        Livewire::test(GlossaryHome::class, ['activity' => $activity])->set('browse', 'pending')->assertDontSee('Plankton')
            ->call('approve', $entry->id, true)->assertNotFound();
        Livewire::actingAs($this->student)->test(GlossaryHome::class, ['activity' => $activity])->call('approve', $entry->id, true)->assertForbidden();

        Livewire::actingAs($this->teacher)->test(GlossaryHome::class, ['activity' => $activity])->assertSee('Pending approval (1)')
            ->call('show', 'pending')->assertSee(['Plankton', $this->student->name])->call('approve', $entry->id, true)->assertSee('Pending approval (0)');
        $this->actingAs($classmate)->get(route('activities.show', $activity))->assertSee('Plankton');

        // A change by the student goes back to waiting, and an old entry cannot be changed at all.
        Livewire::actingAs($this->student)->test(EntryForm::class, ['activity' => $activity, 'entry' => (string) $entry->id])
            ->set('definition', 'Tiny drifters')->call('save')->assertHasNoErrors();
        $this->assertFalse($entry->fresh()->is_approved);
        Entries::approve($entry->fresh(), true);
        $this->travel(31)->minutes();
        $this->get(route('glossary.edit', [$activity, $entry->id]))->assertForbidden();
        Livewire::test(GlossaryHome::class, ['activity' => $activity])->call('delete', $entry->id)->assertForbidden();
    }

    public function test_an_entry_taken_down_by_staff_stays_down_when_its_author_edits_it(): void
    {
        $activity = $this->activity('glossary');
        $entry = $this->entry($activity, 'Kelp', $this->student);
        Livewire::actingAs($this->teacher)->test(ShowEntry::class, ['activity' => $activity, 'entry' => (string) $entry->id])->call('approve', false);

        Livewire::actingAs($this->student)->test(EntryForm::class, ['activity' => $activity, 'entry' => (string) $entry->id])
            ->set('definition', 'Still wrong')->call('save')->assertHasNoErrors();
        $this->assertFalse($entry->fresh()->is_approved);
    }

    public function test_the_same_concept_twice_only_when_allowed(): void
    {
        $activity = $this->activity('glossary');
        $entry = $this->entry($activity, 'Éclair', values: ['aliases' => ['Choux']]);
        $add = fn (string $concept) => Livewire::actingAs($this->student)->test(EntryForm::class, ['activity' => $activity->fresh()])
            ->set('concept', $concept)->set('definition', 'x')->call('save');

        $add('éclair')->assertHasErrors('concept');
        $add('choux')->assertHasErrors('concept');
        $add('Eclair')->assertHasNoErrors();
        Livewire::actingAs($this->teacher)->test(EntryForm::class, ['activity' => $activity, 'entry' => (string) $entry->id])->call('save')->assertHasNoErrors();

        $activity->glossary->update(['allows_duplicates' => true]);
        $add('éclair')->assertHasNoErrors();
    }

    public function test_browsing_and_searching(): void
    {
        $activity = $this->activity('glossary', ['display_format' => 'full_author']);
        $category = $activity->glossary->categories()->create(['name' => 'Animals']);
        $this->entry($activity, 'Anemone', values: ['categories' => [$category->id], 'definition' => 'Stings its prey']);
        $this->travel(1)->minutes();
        $this->entry($activity, 'Barnacle', $this->student, ['aliases' => ['Acorn shell']]);
        $this->travel(1)->minutes();
        $this->entry($activity, '42 fathoms');

        $page = Livewire::actingAs($this->student)->test(GlossaryHome::class, ['activity' => $activity])
            ->assertSeeInOrder(['42 fathoms', 'Anemone', 'Barnacle'])
            ->call('pickLetter', 'A')->assertSee('Anemone')->assertDontSee(['Barnacle', '42 fathoms'])
            ->call('pickLetter', 'special')->assertSee('42 fathoms')->assertDontSee(['Barnacle', 'Anemone'])
            ->call('show', 'category')->set('category', (string) $category->id)->assertSee('Anemone')->assertDontSee('Barnacle')
            ->set('category', 'none')->assertSee('Barnacle')->assertDontSee('Anemone')
            ->call('show', 'date')->set('sort', 'oldest')->assertSeeInOrder(['Anemone', 'Barnacle', '42 fathoms'])
            ->call('show', 'author')->assertSee($this->student->name);
        $page->call('show', 'alphabet')->set('search', 'stings')->assertSee('Anemone')->assertDontSee('Barnacle')
            ->set('fullText', false)->assertDontSee('Anemone')
            ->set('search', 'acorn')->assertSee('Barnacle')
            ->set('search', 'zzz')->assertSee('No entry matches your search');

        $activity->glossary->update(['display_format' => 'dictionary']);
        Livewire::test(GlossaryHome::class, ['activity' => $activity->fresh()])->assertDontSee('Browse by author')->assertDontSee($this->teacher->name);
    }

    public function test_every_display_format_renders(): void
    {
        $activity = $this->activity('glossary');
        $this->entry($activity, 'Coral');

        foreach (['dictionary', 'continuous', 'full_author', 'full', 'encyclopedia', 'list', 'faq'] as $format) {
            $activity->glossary->update(['display_format' => $format]);
            $page = Livewire::actingAs($this->student)->test(GlossaryHome::class, ['activity' => $activity->fresh()])->assertOk()->assertSee('Coral');
            $format === 'list' ? $page->assertDontSee('Meaning of Coral') : $page->assertSee('Meaning of Coral');
        }
    }

    public function test_comments(): void
    {
        $activity = $this->activity('glossary');
        $entry = $this->entry($activity, 'Coral');
        $page = fn (User $user) => Livewire::actingAs($user)->test(ShowEntry::class, ['activity' => $activity->fresh(), 'entry' => (string) $entry->id]);

        $page($this->student)->set('body', 'Nice')->call('comment')->assertForbidden();
        $activity->glossary->update(['allows_comments' => true]);
        $page($this->student)->call('comment')->assertHasErrors('body')->set('body', '<b>Nice</b>')->call('comment')->assertSee('<b>Nice</b>');
        $comment = GlossaryComment::sole();
        $page($this->member())->call('deleteComment', $comment->id)->assertForbidden();
        $page($this->student)->call('deleteComment', $comment->id)->assertDontSee('Nice');
        $this->assertSame(0, GlossaryComment::count());
    }

    public function test_categories_are_managed_by_teachers_only(): void
    {
        $activity = $this->activity('glossary');
        $entry = $this->entry($activity, 'Coral');
        $page = Livewire::actingAs($this->teacher)->test(ManageCategories::class, ['activity' => $activity])
            ->set('name', 'Animals')->call('add')->assertHasNoErrors()->set('name', 'Animals')->call('add')->assertHasErrors('name');
        $category = $activity->glossary->categories()->sole();
        $entry->categories()->attach($category);

        $page->call('edit', $category->id)->set('newName', 'Sea animals')->call('rename')->assertSee('Sea animals')->call('delete', $category->id);
        $this->assertSame(0, $activity->glossary->categories()->count());
        $this->assertModelExists($entry);

        $foreign = $this->activity('glossary')->glossary->categories()->create(['name' => 'Foreign']);
        $page->call('delete', $foreign->id)->assertNotFound();
        $this->actingAs($this->student)->get(route('glossary.categories', $activity))->assertForbidden();
        $this->actingAs($this->member(CourseRole::Assistant))->get(route('glossary.categories', $activity))->assertForbidden();
    }

    public function test_entries_go_out_and_come_in_as_csv(): void
    {
        $from = $this->activity('glossary', fields: ['title' => 'Words']);
        $category = $from->glossary->categories()->create(['name' => 'Animals']);
        $this->entry($from, '=Coral', values: ['definition' => "Two\nlines, \"quoted\"", 'aliases' => ['Reef', 'Polyp'], 'categories' => [$category->id], 'is_linked' => true, 'is_whole_word' => false]);
        $this->entry($from, 'Kelp');
        Entries::approve($this->entry($from, 'Waiting'), false);

        $csv = $this->actingAs($this->teacher)->get(route('glossary.export', $from))->assertOk()->assertDownload('words.csv')->streamedContent();
        $this->assertStringNotContainsString('Waiting', $csv);

        $to = $this->activity('glossary');
        $this->entry($to, 'kelp');
        $this->get(route('glossary.import', $to))->assertOk()->assertSee(['Export to CSV', 'CSV file']);
        $import = fn (string $text) => Livewire::actingAs($this->teacher)->test(ImportEntries::class, ['activity' => $to->fresh()])
            ->set('csv', UploadedFile::fake()->createWithContent('words.csv', $text))->call('importRows');
        $import($csv)->assertHasNoErrors()->assertRedirect(route('activities.show', $to));

        $this->assertSame(2, $to->glossary->entries()->count());
        $coral = $to->glossary->entries()->where('concept', '=Coral')->sole();
        $this->assertSame(["Two\nlines, \"quoted\"", ['Reef', 'Polyp'], ['Animals'], true, true, false], [
            $coral->definition, $coral->aliases->pluck('name')->all(), $coral->categories->pluck('name')->all(), $coral->is_approved, $coral->is_linked, $coral->is_whole_word,
        ]);
        $this->assertNotSame($category->id, $coral->categories->sole()->id);

        // One bad row, and nothing is added.
        $import("Concept;Definition\nShrimp;Small\nSquid;")->assertHasErrors('csv')->assertSee('Row 3');
        $import("Word,Meaning\nShrimp,Small")->assertHasErrors('csv');
        $import('concept,definition')->assertHasErrors('csv');
        $this->assertSame(2, $to->glossary->entries()->count());

        foreach ([$this->student, $this->member(CourseRole::Assistant)] as $user) {
            $this->actingAs($user)->get(route('glossary.import', $to))->assertForbidden();
            $this->get(route('glossary.export', $to))->assertForbidden();
        }
        $this->actingAs(User::factory()->create())->get(route('glossary.export', $to))->assertNotFound();
    }

    public function test_print_view(): void
    {
        $activity = $this->activity('glossary', ['allows_print' => false, 'approves_by_default' => false]);
        $this->entry($activity, 'Coral');
        $this->entry($activity, 'Secret', $this->student);

        $this->actingAs($this->student)->get(route('glossary.print', $activity))->assertForbidden();
        $this->actingAs($this->teacher)->get(route('glossary.print', $activity))->assertOk()->assertSee('Coral')->assertDontSee('Secret');
        $activity->glossary->update(['allows_print' => true]);
        $this->actingAs($this->student)->get(route('glossary.print', $activity))->assertOk();
    }

    public function test_only_the_right_people_reach_entries(): void
    {
        $activity = $this->activity('glossary');
        $entry = $this->entry($activity, 'Coral', $this->student);
        $foreign = $this->entry($this->activity('glossary', course: Course::factory()->create()), 'Foreign');
        $classmate = $this->member();

        $this->actingAs($classmate)->get(route('glossary.edit', [$activity, $entry->id]))->assertForbidden();
        Livewire::test(GlossaryHome::class, ['activity' => $activity])->call('delete', $entry->id)->assertForbidden();
        $this->get(route('glossary.entry', [$activity, $foreign->id]))->assertNotFound();
        $this->actingAs($this->teacher)->get(route('glossary.edit', [$activity, $foreign->id]))->assertNotFound();
        $outsider = User::factory()->create();
        foreach ([route('glossary.create', $activity), route('glossary.entry', [$activity, $entry->id]), route('glossary.print', $activity)] as $url) {
            $this->actingAs($outsider)->get($url)->assertNotFound();
        }

        $activity->update(['closes_at' => now()->subMinute()]);
        $this->actingAs($this->student)->get(route('glossary.create', $activity))->assertForbidden();
        $this->get(route('glossary.entry', [$activity, $entry->id]))->assertOk();
    }

    public function test_an_open_form_is_refused_once_the_right_to_write_is_gone(): void
    {
        $activity = $this->activity('glossary');
        $entry = $this->entry($activity, 'Coral', $this->student);
        $open = fn (array $with) => Livewire::actingAs($this->student)->test(EntryForm::class, ['activity' => $activity] + $with)->set('concept', 'Reef')->assertOk();
        $forms = [$open([]), $open(['entry' => (string) $entry->id])];

        $activity->update(['closes_at' => now()->subMinute()]);

        foreach ($forms as $form) {
            $form->set('concept', 'Kelp')->assertForbidden();
        }
    }

    public function test_a_teacher_trying_out_the_student_role_leaves_nothing_behind(): void
    {
        $activity = $this->activity('glossary', ['allows_comments' => true]);
        $entry = $this->entry($activity, 'Coral');
        $this->actingAs($this->teacher);
        session(["role_switch.{$this->course->id}" => 'student']);

        $this->get(route('glossary.create', $activity))->assertForbidden();
        $this->get(route('glossary.edit', [$activity, $entry->id]))->assertForbidden();
        Livewire::test(ShowEntry::class, ['activity' => $activity, 'entry' => (string) $entry->id])->assertSee('Meaning of Coral')->set('body', 'x')->call('comment')->assertForbidden();
        $this->assertSame([1, 0], [GlossaryEntry::count(), GlossaryComment::count()]);
    }

    public function test_deleting_the_last_entry_takes_completion_back_and_reset_clears_entries(): void
    {
        $activity = $this->activity('glossary', [], ['completion_rule' => 'submitted']);
        $entry = $this->entry($activity, 'Coral', $this->student);
        $this->assertSame([$this->student->id], ActivityTypes::get('glossary')->submitters($activity));

        Livewire::actingAs($this->student)->test(ShowEntry::class, ['activity' => $activity, 'entry' => (string) $entry->id])
            ->call('delete')->assertRedirect(route('activities.show', $activity));
        $this->assertSame(0, ActivityCompletion::count());

        $this->entry($activity, 'Kelp', $this->student);
        ActivityTypes::get('glossary')->reset($activity);
        $this->assertSame(0, GlossaryEntry::count() + ActivityCompletion::count());
    }

    public function test_the_list_runs_no_query_per_entry(): void
    {
        $activity = $this->activity('glossary', ['display_format' => 'full_author', 'per_page' => 50]);
        $count = function (User $user) use ($activity): int {
            Once::flush();
            $user = $user->fresh();
            DB::flushQueryLog();
            DB::enableQueryLog();
            Livewire::actingAs($user)->test(GlossaryHome::class, ['activity' => $activity->fresh()]);

            return count(DB::getQueryLog());
        };

        $this->entry($activity, 'Entry 0', $this->member());
        $this->entry($activity, 'My entry 0', $this->student);
        [$staff, $student] = [$count($this->teacher), $count($this->student)];
        foreach (range(1, 8) as $n) {
            $this->entry($activity, "Entry {$n}", $this->member());
            $this->entry($activity, "My entry {$n}", $this->student);
        }
        $this->assertLessThanOrEqual($staff, $count($this->teacher));
        $this->assertLessThanOrEqual($student, $count($this->student));
    }

    public function test_glossary_words_are_linked_in_course_text(): void
    {
        $glossary = $this->activity('glossary');
        $linked = ['is_linked' => true];
        $hole = $this->entry($glossary, 'Black hole', values: $linked + ['aliases' => ['R&D'], 'definition' => 'A black hole near a Reef.']);
        $reef = $this->entry($glossary, 'Reef', values: $linked + ['is_case_sensitive' => true]);
        $fish = $this->entry($glossary, 'fish', values: $linked + ['is_whole_word' => false]);
        $this->entry($glossary, 'amp', values: $linked);
        $this->entry($glossary, 'plain');
        $waiting = $this->entry($glossary, 'secret', values: $linked);
        Entries::approve($waiting, false);
        $hidden = $this->activity('glossary', fields: ['is_visible' => false]);
        $this->entry($hidden, 'quasar', values: $linked);
        $this->entry($this->activity('glossary', course: Course::factory()->create()), 'nebula', values: $linked);

        $render = function (string $text, ?int $except = null, ?User $user = null): string {
            Once::flush();

            return trim((string) AutoLink::render($text, $this->course, $user ?? $this->student, $except));
        };
        $link = fn (GlossaryEntry $entry, string $words) => '<a href="'.route('glossary.entry', [$entry->activity_id, $entry->id]).'" class="decoration-dotted">'.$words.'</a>';

        $this->assertSame("<p>One {$link($hole, 'black hole')}, two black holes, a black hole.</p>", $render('One black hole, two black holes, a black hole.'));
        $sun = $this->entry($glossary, "Sun's path", values: $linked);
        $this->assertSame("<p>The {$link($sun, "Sun's path")} \"moves\"</p>", str_replace('&quot;', '"', $render('The Sun\'s path "moves"')));
        $this->assertSame("<p>Our {$link($hole, 'R&amp;D')} &amp; you</p>", $render('Our R&D & you'));
        $this->assertSame("<p>a reef, the {$link($reef, 'Reef')}, a sword{$link($fish, 'fish')}</p>", $render('a reef, the Reef, a swordfish'));
        foreach (['# Reef', '`Reef`', '[Reef](https://a.example)', 'plain secret quasar nebula', 'Reefs', ''] as $text) {
            $this->assertStringNotContainsString('glossary', $render($text), $text);
        }
        $this->assertStringNotContainsString('<script', $render('<script>Reef</script> Reef'));
        $this->assertSame('<p>Reef</p>', $render('Reef', $reef->id));
        $this->assertStringContainsString('/entries/', $render('quasar', user: $this->teacher));

        // On an entry's own page: the others, not itself.
        $this->actingAs($this->student)->get(route('glossary.entry', [$glossary, $hole->id]))->assertOk()
            ->assertSee("A black hole near a {$link($reef, 'Reef')}.", false);
    }
}
