<?php

namespace Tests\Feature\Resources;

use App\Content\Outline;
use App\Files\FileStore;
use App\Livewire\Resources\BookView;
use App\Livewire\Resources\ChapterForm;
use App\Models\Activity;
use App\Models\ActivityCompletion;
use App\Models\Book;
use App\Models\BookChapter;
use App\Models\User;
use App\Resources\Chapters;
use App\Support\EditMode;
use Illuminate\Http\UploadedFile;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;

class BookTest extends ResourcesTestCase
{
    /** @param  list<string>  $titles  a leading space makes a subchapter, a leading "-" hides it */
    private function book(array $titles = [], array $settings = []): Activity
    {
        $activity = $this->activity('book', ['title' => 'Field guide']);
        Book::factory()->create(['activity_id' => $activity->id] + $settings);

        foreach ($titles as $position => $title) {
            BookChapter::factory()->create([
                'activity_id' => $activity->id, 'title' => ltrim($title, ' -'), 'body' => 'About '.ltrim($title, ' -').'.', 'position' => $position,
                'is_subchapter' => str_contains($title, ' '), 'is_hidden' => str_contains($title, '-'),
            ]);
        }

        return $activity->fresh();
    }

    private function chapter(Activity $activity, string $title): BookChapter
    {
        return $activity->book->chapters()->firstWhere('title', $title);
    }

    /** @return list<string> */
    private function titles(Activity $activity): array
    {
        return $activity->book->chapters()->get()->map(fn (BookChapter $chapter) => ($chapter->is_subchapter ? ' ' : '').$chapter->title)->all();
    }

    private function form(Activity $activity, ?BookChapter $chapter = null, ?User $as = null): Testable
    {
        return Livewire::actingAs($as ?? $this->person('teacher'))->test(ChapterForm::class, ['activity' => $activity, 'chapter' => $chapter ? (string) $chapter->id : null]);
    }

    public function test_a_teacher_makes_a_book_and_adds_chapters(): void
    {
        $this->add('book')->set('settings.numbering', 'bullets')->call('save')->assertHasNoErrors();
        $activity = Activity::sole();
        $this->assertSame('bullets', $activity->book->numbering);

        $this->actingAs($this->person('student'))->get(route('activities.show', $activity))->assertSee('This book has no chapters yet')->assertDontSee('Add chapter');
        $this->actingAs($this->person('teacher'))->get(route('activities.show', $activity))->assertSee('Add chapter');

        $this->form($activity)->call('save')->assertHasErrors(['title', 'body'])
            ->set('title', 'Shore')->set('body', 'Sand.')->set('is_subchapter', true)->call('save')->call('save')->assertHasNoErrors()
            ->assertRedirect(route('activities.show', [$activity, 'chapter' => BookChapter::sole()->id]));

        $this->assertSame(['Shore'], $this->titles($activity), 'the first chapter is never a subchapter');
    }

    public function test_students_read_one_chapter_at_a_time(): void
    {
        $activity = $this->book(['Shore', ' Sand', 'Sea']);
        $this->actingAs($this->person('student'));

        $this->get(route('activities.show', $activity))->assertOk()->assertSee('About Shore.')->assertDontSee('About Sand.')
            ->assertSee('1.1')->assertSee(route('activities.show', [$activity, 'chapter' => $this->chapter($activity, 'Sand')->id]));
        $this->get(route('activities.show', [$activity, 'chapter' => $this->chapter($activity, 'Sand')->id]))->assertSee('About Sand.')->assertSee('rel="prev"', false)->assertSee('rel="next"', false);
        $this->get(route('activities.show', [$activity, 'chapter' => $this->chapter($activity, 'Sea')->id]))->assertSee('About Sea.')->assertDontSee('rel="next"', false);
        $this->get(route('activities.show', [$activity, 'chapter' => 999]))->assertNotFound();
        $this->get(route('activities.show', [$activity, 'chapter' => 'x']))->assertOk()->assertSee('About Shore.');
    }

    public function test_a_book_can_be_finished_by_reaching_its_last_chapter(): void
    {
        $this->add('book')->set('completion_rule', 'submitted')->call('save')->assertHasNoErrors();
        $empty = Activity::sole();
        $activity = $this->book(['Shore', 'Sea', '-Secret']);
        $activity->update(['completion_rule' => 'submitted']);
        $last = route('activities.show', [$activity, 'chapter' => $this->chapter($activity, 'Sea')->id]);

        $this->actingAs($this->person('teacher'))->get($last)->assertOk()->assertSee('Reach the last chapter');
        $student = $this->person('student');
        $this->actingAs($student)->get(route('activities.show', $activity))->assertOk();
        $this->get(route('activities.show', $empty))->assertOk();
        $this->assertSame(0, ActivityCompletion::count());

        $this->get($last)->assertOk()->assertSee('$refresh()', false);
        $this->get($last)->assertOk()->assertDontSee('$refresh()', false);
        $this->assertSame([$activity->id, $student->id], array_values(ActivityCompletion::sole()->only('activity_id', 'user_id')), 'the hidden chapter after it does not count');
    }

    public function test_hidden_chapters_do_not_exist_for_students(): void
    {
        $activity = $this->book(['Shore', '-Secret', ' Below secret', 'Sea']);
        $secret = $this->chapter($activity, 'Secret');
        $below = $this->chapter($activity, 'Below secret');
        $picture = FileStore::store($below, UploadedFile::fake()->image('map.png'), 'content', User::factory()->create());
        $this->actingAs($this->person('student'));

        $this->get(route('activities.show', $activity))->assertDontSee('Secret')->assertDontSee('Below secret')->assertSee('Sea');
        foreach ([$secret, $below] as $chapter) {
            $this->get(route('activities.show', [$activity, 'chapter' => $chapter->id]))->assertNotFound();
            $this->get(route('books.print', [$activity, 'chapter' => $chapter->id]))->assertNotFound();
        }
        $this->get(route('files.show', $picture))->assertNotFound();
        $this->get(route('books.print', $activity))->assertOk()->assertSee('About Sea.')->assertDontSee('ecret');
        $this->assertSame(['1', '2'], Chapters::outline($activity->book, staff: false)->pluck('number')->all());

        $this->actingAs($this->person('assistant'));
        $this->get(route('activities.show', [$activity, 'chapter' => $secret->id]))->assertOk()->assertSee('About Secret.')->assertSee('hidden from students');
        $this->get(route('files.show', $picture))->assertOk();
    }

    public function test_a_chapter_moves_with_its_subchapters(): void
    {
        $activity = $this->book(['A', ' A1', ' A2', 'B', ' B1', 'C']);
        $view = Livewire::actingAs($this->person('teacher'))->test(BookView::class, ['activity' => $activity]);
        $move = function (string $title, int $step) use ($activity, $view) {
            $view->call('moveChapter', $this->chapter($activity, $title)->id, $step);

            return implode(',', $this->titles($activity));
        };

        $this->assertSame('B, B1,A, A1, A2,C', $move('B', -1));
        $this->assertSame('B, B1,A, A1, A2,C', $move('B', -1), 'already first');
        $this->assertSame('B, B1,A, A2, A1,C', $move('A2', -1));
        $this->assertSame('B, B1, A2,A, A1,C', $move('A2', -1), 'a subchapter passes into the chapter above');
        $this->assertSame('B, B1, A2,C,A, A1', $move('C', -9));
        $move('B1', 1);
        $move('A2', -1);
        $this->assertSame('B, A2, B1,C,A, A1', $move('A2', -1), 'a subchapter never comes first');
    }

    public function test_new_chapters_go_where_the_plus_was_pressed(): void
    {
        $activity = $this->book(['A', ' A1', 'B']);
        $a = $this->chapter($activity, 'A');

        Chapters::add($activity->book, $a, 'New sub', true);
        Chapters::add($activity->book, $a, 'New main', false);
        Chapters::add($activity->book, null, 'Last', false);

        $this->assertSame(['A', ' New sub', ' A1', 'New main', 'B', 'Last'], $this->titles($activity));
    }

    public function test_deleting_a_chapter_takes_its_subchapters_and_pictures(): void
    {
        $activity = $this->book(['A', ' A1', 'B']);
        $picture = FileStore::store($this->chapter($activity, 'A1'), UploadedFile::fake()->image('map.png'), 'content', User::factory()->create());

        Livewire::actingAs($this->person('teacher'))->test(BookView::class, ['activity' => $activity])
            ->call('deleteChapter', $this->chapter($activity, 'A')->id)->assertSee('About B.');

        $this->assertSame(['B'], $this->titles($activity));
        $this->assertNull($picture->fresh());
    }

    public function test_only_teachers_change_a_book_and_controls_need_edit_mode(): void
    {
        $activity = $this->book(['A', 'B']);
        $chapter = $this->chapter($activity, 'A');

        foreach (['admin' => 200, 'teacher' => 200, 'assistant' => 403, 'student' => 403, 'other' => 404, 'teacher elsewhere' => 404] as $role => $status) {
            $this->actingAs($this->person($role));
            $this->get(route('books.chapters.create', $activity))->assertStatus($status);
            $this->get(route('books.chapters.edit', [$activity, $chapter]))->assertStatus($status);
        }

        foreach (['moveChapter', 'hideChapter', 'deleteChapter'] as $action) {
            foreach (['assistant', 'student'] as $role) {
                Livewire::actingAs($this->person($role))->test(BookView::class, ['activity' => $activity])
                    ->call($action, $chapter->id, 1)->assertForbidden();
            }
        }

        $this->actingAs($this->person('teacher'));
        $this->get(route('activities.show', $activity))->assertDontSee('Move B up');
        EditMode::put(true);
        $this->get(route('activities.show', $activity))->assertSee('Move B up');
        $this->actingAs($this->person('student'))->get(route('activities.show', $activity))->assertDontSee('Move B up');
    }

    public function test_chapters_of_another_book_are_out_of_reach(): void
    {
        $mine = $this->book(['A']);
        $other = $this->chapter($this->book(['Other']), 'Other');
        $this->actingAs($this->person('teacher'));

        foreach (['moveChapter', 'hideChapter', 'deleteChapter'] as $action) {
            Livewire::test(BookView::class, ['activity' => $mine])->call($action, $other->id, 1)->assertNotFound();
            $this->assertFalse($other->fresh()->is_hidden);
        }

        $this->get(route('books.chapters.edit', [$mine, $other]))->assertNotFound();
        $this->get(route('books.chapters.create', [$mine, 'after' => $other->id]))->assertNotFound();
        $this->get(route('activities.show', [$mine, 'chapter' => $other->id]))->assertNotFound();
        $this->get(route('books.chapters.create', Activity::factory()->for($this->section)->page()->create()))->assertNotFound();
    }

    public function test_editing_a_chapter_keeps_or_drops_its_pictures(): void
    {
        $activity = $this->book(['A', ' A1']);
        $chapter = $this->chapter($activity, 'A1');

        $this->form($activity, $chapter)->assertSet('title', 'A1')->assertSet('is_subchapter', true)
            ->set('image', UploadedFile::fake()->image('map.png'))->call('save')->assertHasErrors('image_alt')
            ->set('image_alt', 'A map')->call('save')->assertHasNoErrors();

        $picture = $chapter->files()->sole();
        $this->assertStringContainsString("![A map](/files/{$picture->id})", $chapter->fresh()->body);

        $this->form($activity, $chapter)->set('body', 'No picture')->set('is_subchapter', false)->call('save')->assertHasNoErrors();
        $this->assertNull($picture->fresh());
        $this->assertSame(['A', 'A1'], $this->titles($activity));
    }

    public function test_the_print_page_holds_the_whole_book_or_one_chapter(): void
    {
        $activity = $this->book(['Shore', ' Sand', 'Sea'], ['custom_titles' => false]);
        $this->actingAs($this->person('student'));

        $this->get(route('books.print', $activity))->assertOk()->assertSee('About Shore.')->assertSee('About Sand.')->assertSee('About Sea.');
        $this->get(route('books.print', [$activity, 'chapter' => $this->chapter($activity, 'Shore')->id]))->assertSee('About Sand.')->assertDontSee('About Sea.');
        $this->get(route('books.print', [$activity, 'chapter' => $this->chapter($activity, 'Sand')->id]))->assertSee('About Sand.')->assertDontSee('About Shore.');

        $activity->update(['is_visible' => false]);
        $this->get(route('books.print', $activity))->assertNotFound();
    }

    public function test_custom_titles_leave_the_heading_to_the_author(): void
    {
        $activity = $this->book(['Shore'], ['custom_titles' => true]);

        $this->actingAs($this->person('student'))->get(route('activities.show', $activity))->assertSee('Shore')->assertDontSee('<h2 class="text-2xl', false);
    }

    public function test_a_copy_has_its_own_chapters_and_pictures(): void
    {
        $activity = $this->book(['A', ' A1', '-B'], ['numbering' => 'none']);
        $this->form($activity, $this->chapter($activity, 'A1'))->set('image', UploadedFile::fake()->image('map.png'))->set('image_alt', 'A map')->call('save')->assertHasNoErrors();

        $copy = Outline::duplicate($activity);

        $this->assertSame(['A', ' A1', 'B'], $this->titles($copy));
        $this->assertSame('none', $copy->book->numbering);
        $this->assertTrue($this->chapter($copy, 'B')->is_hidden);
        $chapter = $this->chapter($copy, 'A1');
        $this->assertStringContainsString('(/files/'.$chapter->files()->sole()->id.')', $chapter->body);
        $this->assertSame(6, BookChapter::count());
    }
}
