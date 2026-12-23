<?php

namespace Tests\Feature\Teamwork;

use App\Activities\ActivityTypes;
use App\Content\Outline;
use App\Enums\CourseRole;
use App\Groups\Groups;
use App\Livewire\Content\CreateActivity;
use App\Livewire\Content\EditActivity;
use App\Livewire\Wiki\WikiView;
use App\Models\Activity;
use App\Models\Group;
use App\Models\Section;
use App\Models\User;
use App\Models\Wiki;
use App\Models\WikiPage;
use App\Wiki\LineDiff;
use App\Wiki\WikiPages;
use App\Wiki\WikiText;
use Illuminate\Database\UniqueConstraintViolationException;
use Illuminate\Http\UploadedFile;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;

class WikiTest extends TeamworkTestCase
{
    /** @param  array<string, mixed>  $settings */
    private function wiki(array $settings = [], array $values = []): Activity
    {
        return $this->activity('wiki', Wiki::class, $settings, $values);
    }

    private function page(Activity $wiki, string $title, string $body, ?User $by = null, string $space = 'all'): WikiPage
    {
        $base = WikiPages::find($wiki, $space, $title)?->current->number ?? 0;

        return WikiPages::write($wiki, $space, $title, $body, $by ?? $this->teacher, $base);
    }

    /** @param  array<string, string>  $address */
    private function open(User $user, Activity $wiki, array $address = []): Testable
    {
        return Livewire::actingAs($user)->withQueryParams($address)->test(WikiView::class, ['activity' => $wiki]);
    }

    private static function says(string $text): \Closure
    {
        return fn (string $event, array $toast) => str_contains($toast['slots']['text'], $text);
    }

    // Settings

    public function test_a_teacher_adds_a_wiki_and_its_first_page_keeps_its_name(): void
    {
        $section = Section::factory()->for($this->course)->create();
        $form = Livewire::actingAs($this->teacher)->test(CreateActivity::class, ['course' => $this->course, 'section' => $section, 'type' => 'wiki'])
            ->set('title', 'Class notes');

        $form->call('save')->assertHasErrors('settings.first_page');
        $form->set('settings.first_page', 'A [bad] name')->call('save')->assertHasErrors('settings.first_page');
        $form->set('settings.first_page', 'Welcome')->call('save')->assertHasNoErrors();

        $wiki = Activity::where('type', 'wiki')->sole();
        $this->assertSame(['Welcome', 'collaborative'], [$wiki->wiki->first_page, $wiki->wiki->mode]);

        $edit = fn () => Livewire::test(EditActivity::class, ['activity' => $wiki->fresh()])
            ->set('settings.first_page', 'Renamed')->set('settings.mode', 'individual');

        $edit()->call('save')->assertHasNoErrors();
        $this->assertSame(['Welcome', 'individual'], [$wiki->fresh()->wiki->first_page, $wiki->fresh()->wiki->mode]);

        $this->page($wiki->fresh(), 'Welcome', 'Hello', $this->student, "u{$this->student->id}");
        $edit()->set('settings.mode', 'collaborative')->call('save');
        $this->assertSame('individual', $wiki->fresh()->wiki->mode);
    }

    public function test_the_activity_page_shows_the_wiki_and_refuses_people_outside_the_course(): void
    {
        $wiki = $this->wiki();
        $this->page($wiki, 'Home', '## Hello class');

        $this->actingAs($this->student)->get(route('activities.show', $wiki))->assertOk()->assertSee('Hello class')->assertDontSee('Administration');
        $this->actingAs($this->teacher)->get(route('activities.show', $wiki))->assertOk()->assertSee('Administration');
        $this->actingAs(User::factory()->create())->get(route('activities.show', $wiki))->assertNotFound();

        foreach (['edit', 'comments', 'history', 'map', 'files', 'administration'] as $tab) {
            $this->actingAs($this->teacher)->get(WikiPages::url($wiki, 'all', 'Home', $tab))->assertOk();
            $this->actingAs($this->teacher)->get(WikiPages::url($wiki, 'all', 'Nowhere', $tab))->assertOk();
        }
    }

    // Pages and links

    public function test_a_title_is_used_once_in_each_wiki(): void
    {
        $wiki = $this->wiki();
        $page = ['activity_id' => $wiki->id, 'title' => 'Home', 'title_key' => 'home'];

        WikiPage::create($page + ['space' => 'all']);
        WikiPage::create($page + ['space' => 'u1']);

        $this->expectException(UniqueConstraintViolationException::class);
        WikiPage::create($page + ['space' => 'all']);
    }

    public function test_a_student_writes_the_first_page_and_then_a_page_it_links_to(): void
    {
        $wiki = $this->wiki();

        $this->open($this->student, $wiki)->assertSee('This page has not been written yet')->assertSee('Write this page');
        $this->open($this->student, $wiki, ['tab' => 'edit'])
            ->call('save')->assertHasErrors('body')
            ->set('body', 'See [[Water cycle|the cycle]].')->call('save')->assertHasNoErrors()
            ->assertRedirect(WikiPages::url($wiki, 'all', 'Home'));

        $this->open($this->classmate, $wiki)->assertSee('the cycle')->assertSee('not written yet')
            ->assertSeeHtml(e(WikiPages::url($wiki, 'all', 'Water cycle')));

        $this->open($this->classmate, $wiki, ['title' => 'Water cycle', 'tab' => 'edit'])->set('body', 'Rain.')->call('save');
        $this->open($this->student, $wiki)->assertDontSee('not written yet');
        // A title is the same page whatever its capitals and spaces.
        $this->open($this->student, $wiki, ['title' => ' water  CYCLE '])->assertSee('Rain.')->assertSet('title', 'Water cycle');
    }

    public function test_links_are_safe_and_stay_out_of_code(): void
    {
        $wiki = $this->wiki();
        $html = (string) WikiText::render("[[Tom & Jerry]] `[[Code]]` [[A|<script>alert(1)</script>]] [[<b>x</b>]] [web [[In]]](https://example.com)\n\n<script>bad()</script>", $wiki, 'all');

        $this->assertStringContainsString(e(route('activities.show', [$wiki, 'space' => 'all', 'title' => 'Tom & Jerry'])), $html);
        $this->assertStringContainsString('<code>[[Code]]</code>', $html);
        $this->assertMatchesRegularExpression('/<\/a>, then/', (string) WikiText::render('[[A]], then', $wiki, 'all'));
        $this->assertStringNotContainsString('<script', $html);
        $this->assertStringNotContainsString('<b>', $html);
        $this->assertSame(['tom & jerry', 'a'], array_keys(WikiText::links('[[Tom & Jerry]] `[[Code]]` [[A|b]] [[a]]')));
    }

    public function test_bad_addresses_are_not_found(): void
    {
        $wiki = $this->wiki();

        $this->actingAs($this->student);
        $this->get(route('activities.show', [$wiki, 'space' => "u{$this->classmate->id}"]))->assertNotFound();
        $this->get(route('activities.show', [$wiki, 'title' => 'a|b']))->assertNotFound();
        $this->get(route('activities.show', [$wiki, 'title' => str_repeat('a', 201)]))->assertNotFound();
        $this->get(route('activities.show', [$wiki, 'title' => ['a'], 'tab' => ['b'], 'space' => ['c']]))->assertOk();
    }

    // Writing together

    public function test_a_page_is_locked_while_somebody_writes(): void
    {
        $wiki = $this->wiki();
        $this->page($wiki, 'Home', 'One');

        $ada = $this->open($this->student, $wiki, ['tab' => 'edit'])->assertSet('writing', true)->assertSet('body', 'One');
        $this->open($this->classmate, $wiki, ['tab' => 'edit'])->assertSet('writing', false)
            ->assertSee('Ada First is writing in this page now')->assertDontSee('Take over')
            ->set('body', 'Mine')->call('save')->assertForbidden();
        $this->open($this->classmate, $wiki, ['tab' => 'edit'])->call('takeOver')->assertForbidden();

        // The browser keeps the lock alive, and it ends three minutes after the last call.
        $this->travel(2)->minutes();
        $this->actingAs($this->student);
        $ada->call('keepLock');
        $this->travel(2)->minutes();
        $this->open($this->classmate, $wiki, ['tab' => 'edit'])->assertSet('writing', false);
        $this->travel(2)->minutes();
        $this->open($this->classmate, $wiki, ['tab' => 'edit'])->assertSet('writing', true)->call('stopWriting');
        $this->assertNull(WikiPage::sole()->locked_by);
    }

    public function test_nobody_silently_overwrites_a_newer_version(): void
    {
        $wiki = $this->wiki();
        $this->page($wiki, 'Home', 'One');

        $ada = $this->open($this->student, $wiki, ['tab' => 'edit'])->set('body', 'Text by Ada');
        $this->open($this->teacher, $wiki, ['tab' => 'edit'])->assertSee('Take over')->call('takeOver')->assertSet('writing', true)
            ->set('body', 'Text by Tara')->call('save')->assertHasNoErrors();

        $this->actingAs($this->student);
        $ada->call('save')->assertHasErrors('body')->assertSet('body', 'Text by Ada');
        $this->assertSame('Text by Tara', WikiPage::sole()->current->body);

        $ada->call('save')->assertHasNoErrors();
        $this->assertSame(['One', 'Text by Tara', 'Text by Ada'], WikiPage::sole()->versions()->orderBy('number')->pluck('body')->all());

        // Two people writing the same new page.
        $first = $this->open($this->student, $wiki, ['title' => 'New', 'tab' => 'edit'])->set('body', 'A');
        $second = $this->open($this->classmate, $wiki, ['title' => 'New', 'tab' => 'edit'])->set('body', 'B');
        $this->actingAs($this->student);
        $first->call('save')->assertHasNoErrors();
        $this->actingAs($this->classmate);
        $second->call('save')->assertHasErrors('body');
    }

    public function test_saving_without_a_change_makes_no_version(): void
    {
        $wiki = $this->wiki();
        $this->page($wiki, 'Home', 'One');

        $this->open($this->student, $wiki, ['tab' => 'edit'])->call('save')->assertHasNoErrors()->assertDispatched('toast-show', self::says('Nothing changed'));

        $this->assertSame(1, WikiPage::sole()->versions()->count());
        $this->assertNull(WikiPage::sole()->locked_by);

        $this->page($wiki, 'Home', 'Two');
        $this->open($this->student, $wiki, ['tab' => 'edit'])->set('body', 'One')->call('save')->assertDispatched('toast-show', self::says('New version saved'));
        $this->open($this->student, $wiki, ['tab' => 'history'])->call('restoreVersion', 1)->assertDispatched('toast-show', self::says('Nothing changed'));
        $this->open($this->student, $wiki, ['tab' => 'history'])->call('restoreVersion', 2)->assertDispatched('toast-show', self::says('Version 2 is the current text again'));
        $this->assertSame(4, WikiPage::sole()->versions()->count());
    }

    public function test_a_writer_hears_that_someone_took_over_and_keeps_the_text(): void
    {
        $wiki = $this->wiki();
        $this->page($wiki, 'Home', 'One');

        $ada = $this->open($this->student, $wiki, ['tab' => 'edit'])->set('body', 'Text by Ada')->call('keepLock')->assertHasNoErrors();
        $this->open($this->teacher, $wiki, ['tab' => 'edit'])->call('takeOver');

        $this->actingAs($this->student);
        $ada->call('keepLock')->assertHasErrors('body')->assertSee('Tara Teacher is writing in this page now')->assertSet('body', 'Text by Ada')->assertSee('Page text');
        $this->assertSame($this->teacher->id, WikiPage::sole()->locked_by);
    }

    public function test_a_closed_wiki_can_be_read_but_not_written(): void
    {
        $wiki = $this->wiki(values: ['closes_at' => now()->addHour()]);
        $this->page($wiki, 'Home', 'One');
        $open = $this->open($this->student, $wiki, ['tab' => 'edit'])->set('body', 'Two');

        $this->travel(2)->hours();

        $open->call('save')->assertForbidden();
        $this->open($this->student, $wiki, ['tab' => 'edit'])->assertSet('tab', 'view')->assertSee('One');
        $this->open($this->student, $wiki)->set('comment', 'Late')->call('addComment')->assertForbidden();
        $this->open($this->student, $wiki)->call('restoreVersion', 1)->assertForbidden();
        $this->open($this->teacher, $wiki, ['tab' => 'edit'])->assertSet('writing', true);
    }

    // Whose wiki

    public function test_in_an_individual_wiki_only_the_student_and_staff_see_the_pages(): void
    {
        $wiki = $this->wiki(['mode' => 'individual']);
        $mine = "u{$this->student->id}";

        $this->open($this->student, $wiki, ['tab' => 'edit'])->assertSet('space', $mine)->set('body', 'My diary')->call('save');
        $page = WikiPage::sole();
        $this->assertSame([$this->student->id, null], [$page->user_id, $page->group_id]);

        $this->open($this->classmate, $wiki)->assertDontSee('My diary');
        $this->actingAs($this->classmate)->get(WikiPages::url($wiki, $mine, 'Home'))->assertNotFound();
        $this->assertFalse($this->classmate->can('view', $page));
        $this->assertTrue($this->student->can('view', $page));

        $this->open($this->teacher, $wiki)->assertSet('space', $mine)->assertSee('My diary')->assertSee('Ben Second')
            ->set('picked', "u{$this->classmate->id}")->assertRedirect(WikiPages::url($wiki, "u{$this->classmate->id}", 'Home'));
    }

    public function test_groups_have_their_own_wiki(): void
    {
        $wiki = $this->wiki(values: ['group_mode' => 'separate']);
        [$red, $blue] = [Group::factory()->for($this->course)->create(['name' => 'Red']), Group::factory()->for($this->course)->create(['name' => 'Blue'])];
        Groups::add($red, [$this->student->id]);
        Groups::add($blue, [$this->classmate->id]);
        $outsider = $this->member('Cy Alone');
        $assistant = $this->member('Ola Helper', CourseRole::Assistant);

        $this->open($this->student, $wiki, ['tab' => 'edit'])->assertSet('space', "g{$red->id}")->set('body', 'Red plan')->call('save');

        $this->open($this->classmate, $wiki)->assertSet('space', "g{$blue->id}")->assertDontSee('Red plan');
        $this->actingAs($this->classmate)->get(WikiPages::url($wiki, "g{$red->id}", 'Home'))->assertNotFound();
        $this->open($outsider, $wiki)->assertSee('you are not in a group yet');
        $this->open($assistant, $wiki)->assertSee('you are not in a group yet');
        $this->open($this->teacher, $wiki, ['space' => "g{$red->id}"])->assertSee('Red plan');

        $wiki->update(['group_mode' => 'visible']);

        // Others may read now, but not write.
        $this->open($this->classmate, $wiki->fresh(), ['space' => "g{$red->id}", 'tab' => 'edit'])->assertSet('tab', 'view')->assertSee('Red plan')
            ->set('comment', 'Hi')->call('addComment')->assertForbidden();
        $this->open($outsider, $wiki->fresh(), ['space' => 'all'])->assertDontSee('Write this page');
    }

    public function test_the_teacher_is_told_when_the_group_settings_hide_pages(): void
    {
        $wiki = $this->wiki();
        $this->page($wiki, 'Home', 'For everyone');
        $red = Group::factory()->for($this->course)->create(['name' => 'Red']);
        Groups::add($red, [$this->student->id]);
        $note = 'Students cannot open some pages of this wiki';

        $this->open($this->teacher, $wiki)->assertDontSee($note);

        $wiki->update(['group_mode' => 'separate']);
        $this->open($this->teacher, $wiki->fresh())->assertSee($note);
        $this->open($this->student, $wiki->fresh())->assertDontSee('For everyone')->assertDontSee($note);

        // With visible groups everyone may read the shared pages again.
        $wiki->update(['group_mode' => 'visible']);
        $this->open($this->teacher, $wiki->fresh())->assertDontSee($note);

        $this->page($wiki->fresh(), 'Home', 'Red plan', $this->student, "g{$red->id}");
        $wiki->update(['group_mode' => 'none']);
        $this->open($this->teacher, $wiki->fresh())->assertSee($note);
    }

    public function test_a_reader_who_cannot_write_is_told_so(): void
    {
        $wiki = $this->wiki(values: ['closes_at' => now()->addHour()]);
        $this->page($wiki, 'Home', 'One');
        $note = 'You can read this wiki, but you cannot change it or comment on it';

        $this->open($this->student, $wiki, ['tab' => 'comments'])->assertDontSee($note);
        $this->travel(2)->hours();
        $this->open($this->student, $wiki, ['tab' => 'comments'])->assertSee($note);
        // The tab that is marked is the one on screen.
        $this->open($this->student, $wiki, ['title' => 'Nowhere', 'tab' => 'history'])->assertSee($note)
            ->assertSee('This page has not been written yet')->assertViewHas('currentTab', 'view');
    }

    public function test_a_teacher_trying_out_the_student_role_only_looks(): void
    {
        $wiki = $this->wiki();
        session(["role_switch.{$this->course->id}" => 'student']);

        $this->open($this->teacher, $wiki, ['tab' => 'edit'])->assertSet('tab', 'view')->assertDontSee('Write this page');
    }

    // Comments, history, files, map

    public function test_people_comment_and_remove_only_their_own_comments(): void
    {
        $wiki = $this->wiki();
        $page = $this->page($wiki, 'Home', 'One');

        $this->open($this->student, $wiki, ['tab' => 'comments'])->assertSee('No comments on this page')
            ->call('addComment')->assertHasErrors('comment')
            ->set('comment', 'Good **start**')->call('addComment')->assertHasNoErrors()->assertSeeHtml('<strong>start</strong>');
        $comment = $page->comments()->sole();

        $this->open($this->classmate, $wiki, ['tab' => 'comments'])->assertSee('Good')->call('removeComment', $comment->id)->assertForbidden();
        $this->open($this->student, $wiki, ['tab' => 'comments'])->call('removeComment', $comment->id)->assertOk();
        $this->assertSoftDeleted($comment);
        WikiPages::comment($page, $this->student, 'Again');
        $this->open($this->teacher, $wiki, ['tab' => 'comments'])->call('removeComment', $page->comments()->sole()->id)->assertDontSee('Again');
    }

    public function test_history_shows_compares_and_restores_versions(): void
    {
        $wiki = $this->wiki();
        $this->page($wiki, 'Home', "Same\nOld line", $this->student);
        $this->page($wiki, 'Home', "Same\nNew line", $this->classmate);

        $history = $this->open($this->student, $wiki, ['tab' => 'history'])->assertSee('Ada First')->assertSee('Ben Second')->assertDontSee('Delete');
        $history->call('compare')->assertHasErrors(['from', 'to']);
        $history->set('from', '1')->set('to', '1')->call('compare')->assertHasErrors('to');
        $history->set('from', '2')->set('to', '1')->call('compare')->assertHasNoErrors()->assertSeeText('Removed: Old line')->assertSeeText('Added: New line');
        $history->call('openVersion', 1)->assertSee('Old line')->assertDontSee('Removed:');
        $history->call('restoreVersion', 1)->assertHasNoErrors();

        $this->assertSame([3, "Same\nOld line"], [WikiPage::sole()->current->number, WikiPage::sole()->current->body]);
        $this->open($this->student, $wiki, ['tab' => 'history'])->call('removeVersion', 2)->assertForbidden();

        $staff = $this->open($this->teacher, $wiki, ['tab' => 'history'])->call('removeVersion', 2)->assertHasNoErrors()->call('removeVersion', 1);
        $staff->call('removeVersion', 3)->assertHasErrors('version');
        $this->assertSame([3], WikiPage::sole()->versions()->pluck('number')->all());
    }

    public function test_nothing_is_reached_through_another_wiki(): void
    {
        [$wiki, $other] = [$this->wiki(), $this->wiki()];
        $this->page($wiki, 'Home', 'One');
        $foreign = $this->page($other, 'Home', 'Other');
        $this->page($other, 'Home', 'Other again');
        $comment = WikiPages::comment($foreign, $this->teacher, 'Hi');

        foreach ([['openVersion', 2], ['restoreVersion', 2], ['removeVersion', 2], ['removeComment', $comment->id], ['removePage', $foreign->id], ['restorePage', $foreign->id], ['removeFile', 1]] as [$action, $id]) {
            $this->open($this->teacher, $wiki, ['tab' => 'history'])->call($action, $id)->assertNotFound();
        }

        $this->open($this->teacher, $wiki, ['tab' => 'history'])->set('from', '1')->set('to', '2')->call('compare')->assertNotFound();
    }

    public function test_files_belong_to_a_page_and_follow_its_readers(): void
    {
        $wiki = $this->wiki(['mode' => 'individual']);
        $this->page($wiki, 'Home', 'One', $this->student, "u{$this->student->id}");

        $files = $this->open($this->student, $wiki, ['tab' => 'files'])->call('addFiles')->assertHasErrors('uploads');
        $files->set('uploads', [UploadedFile::fake()->create('virus.exe', 1)])->call('addFiles')->assertHasErrors('uploads.0');
        $files->set('uploads', [UploadedFile::fake()->image('leaf.png')])->call('addFiles')->assertHasNoErrors()->assertSee('leaf.png');
        $file = WikiPage::sole()->files()->sole();

        $this->actingAs($this->student)->get($file->url())->assertOk();
        $this->actingAs($this->teacher)->get($file->url())->assertOk();
        $this->actingAs($this->classmate)->get($file->url())->assertNotFound();
        $this->assertFalse($this->classmate->can('delete', $file));

        $this->open($this->student, $wiki, ['tab' => 'files'])->call('removeFile', $file->id)->assertDontSee('leaf.png');
    }

    public function test_the_map_lists_links_orphans_and_the_tree(): void
    {
        $wiki = $this->wiki();
        $this->page($wiki, 'Home', '[[Rivers]] [[Lakes]]');
        $this->page($wiki, 'Rivers', '[[Home]] [[2024]]', $this->student);
        $this->page($wiki, 'Lost island', '[[Lost island]]');

        $map = $this->open($this->student, $wiki, ['tab' => 'map'])->assertSee('Lost island')->assertSee('Rivers');
        $map->set('map', 'index')->assertSeeInOrder(['Home', 'Rivers', '2024', 'Lakes'])->assertDontSee('Lost island');
        $map->set('map', 'orphaned')->assertSee('Lost island')->assertDontSee('Rivers');
        $map->set('map', 'links')->assertSeeInOrder(['Pages this one links to', 'Rivers', 'Lakes', 'Pages that link here', 'Rivers']);
        $map->set('map', 'mine')->assertSee('Rivers')->assertDontSee('Lost island');
        $map->set('map', 'updated')->assertSee('Lost island');
        $map->set('map', 'nonsense')->assertOk();

        // Without a first page there is nothing to start from.
        WikiPages::remove(WikiPages::find($wiki, 'all', 'Home'));
        $this->open($this->student, $wiki, ['title' => 'Nowhere', 'tab' => 'map'])->set('map', 'index')->assertSee('None');
    }

    // Staff

    public function test_staff_remove_and_restore_pages(): void
    {
        $wiki = $this->wiki();
        $page = $this->page($wiki, 'Home', 'Rude words', $this->student);

        $this->open($this->student, $wiki, ['tab' => 'administration'])->assertSet('tab', 'view')->call('removePage', $page->id)->assertForbidden();
        $admin = $this->open($this->teacher, $wiki, ['tab' => 'administration'])->call('removePage', $page->id)->assertSee('Removed pages');

        $this->open($this->student, $wiki)->assertDontSee('Rude words')->assertSee('This page has not been written yet');
        $new = $this->page($wiki, 'Home', 'Better', $this->student);
        $this->assertSame(1, $new->versions()->count());

        $this->actingAs($this->teacher);
        $admin->call('restorePage', $page->id)->assertHasErrors('restore');
        $admin->call('removePage', $new->id)->call('restorePage', $page->id)->assertHasNoErrors();
        $this->assertSame('Rude words', WikiPages::find($wiki, 'all', 'home')->current->body);
    }

    public function test_reset_clears_everything_and_a_copy_starts_empty(): void
    {
        $wiki = $this->wiki(['first_page' => 'Start']);
        $page = $this->page($wiki, 'Start', 'One');
        WikiPages::comment($page, $this->student, 'Hi');
        $this->open($this->teacher, $wiki, ['tab' => 'files'])->set('uploads', [UploadedFile::fake()->image('leaf.png')])->call('addFiles');
        WikiPages::remove($this->page($wiki, 'Gone', 'Two'));

        $copy = Outline::duplicate($wiki);
        $this->assertSame(['Start', 0], [$copy->wiki->first_page, $copy->wiki->pages()->count()]);

        ActivityTypes::get('wiki')->reset($wiki);

        foreach (['wiki_pages', 'wiki_versions', 'wiki_comments', 'files'] as $table) {
            $this->assertDatabaseCount($table, 0);
        }
    }

    public function test_the_comparison_of_two_texts(): void
    {
        $this->assertSame(
            [['same', 'a'], ['removed', 'b'], ['same', 'c'], ['added', 'x'], ['same', 'd'], ['removed', 'e'], ['added', 'f']],
            LineDiff::between("a\nb\nc\nd\ne", "a\nc\nx\nd\nf"),
        );
        $this->assertSame([['same', 'a']], LineDiff::between('a', 'a'));

        $long = implode("\n", range(1, 1500));
        $this->assertCount(3000, LineDiff::between($long, implode("\n", range(2001, 3500))));
    }
}
