<?php

namespace Tests\Feature\Review;

use App\Backups\Archive;
use App\Backups\BadBackup;
use App\Backups\Restorer;
use App\Backups\Writer;
use App\Enums\CourseRole;
use App\Forums\Discussions;
use App\Groups\Groups;
use App\Lesson\Attempts;
use App\Lesson\Pages;
use App\Livewire\Calendar\EventForm;
use App\Livewire\Calendar\Imports;
use App\Livewire\Feedback\EditQuestions;
use App\Livewire\Lesson\PageForm;
use App\Livewire\Lesson\PlayLesson;
use App\Models\Activity;
use App\Models\CalendarEvent;
use App\Models\Category;
use App\Models\Course;
use App\Models\User;
use App\Models\WikiPage;
use App\Notifications\Forums\ForumDigest;
use App\Notifications\Forums\PostPublished;
use App\Personal\Events;
use App\Personal\Ical;
use App\Wiki\WikiPages;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Storage;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Feature\Activities\ActivitiesTestCase;

/** Files, addresses and texts that people bring in: backups, calendars and pictures in posts. */
class V2InputTest extends ActivitiesTestCase
{
    /** An id that ends the text it is printed in and goes on as code. */
    private const string FORGED = "'+alert(1)+'";

    protected function setUp(): void
    {
        parent::setUp();

        Storage::fake('local');
    }

    public function test_wiki_pages_stay_with_their_owner_when_ids_differ_after_a_restore(): void
    {
        [$ann, $bob, $gone] = [$this->student, $this->member(), $this->member()];
        $journal = $this->activity('wiki', ['mode' => 'individual', 'first_page' => 'Home']);
        $shared = $this->activity('wiki', ['mode' => 'collaborative', 'first_page' => 'Home'], ['group_mode' => 'separate']);
        $red = Groups::create($this->course, ['name' => 'Red']);
        Groups::add($red, [$ann->id]);

        foreach ([[$journal, "u{$ann->id}", $ann], [$journal, "u{$gone->id}", $gone], [$shared, "g{$red->id}", $ann], [$shared, 'all', $ann]] as [$wiki, $space, $by]) {
            WikiPages::write($wiki, $space, "Page of {$space}", 'Private words', $by, 0);
        }

        $path = $this->pack($this->course);
        // On the other site Bob has the number that Ann has here, and one person has no account.
        [$annEmail, $bobEmail] = [$ann->email, $bob->email];
        $ann->update(['email' => 'free@example.com']);
        $bob->update(['email' => $annEmail]);
        $ann->update(['email' => $bobEmail]);
        $gone->update(['email' => 'other@example.com']);
        [$ann, $bob] = [$bob->fresh(), $ann->fresh()];

        $copy = $this->restore($path);
        $copy->update(['is_published' => true]);
        $pages = WikiPage::whereRelation('activity', 'course_id', $copy->id)->orderBy('id')->get()->keyBy('title');
        $group = $copy->groups()->sole();

        $this->assertSame(
            ["Page of u{$bob->id}" => "u{$ann->id}", "Page of g{$red->id}" => "g{$group->id}", 'Page of all' => 'all'],
            $pages->map->space->all(),
        );
        $this->assertTrue($ann->can('view', $pages["Page of u{$bob->id}"]));
        $this->assertFalse($bob->can('view', $pages["Page of u{$bob->id}"]));
        $this->assertTrue($ann->can('view', $pages["Page of g{$red->id}"]));
        $this->assertFalse($bob->can('view', $pages["Page of g{$red->id}"]));
    }

    public function test_the_teacher_of_a_restored_copy_cannot_change_a_series_of_events_in_the_first_course(): void
    {
        Events::create($this->teacher, ['type' => 'course', 'course_id' => $this->course->id, 'title' => 'Lab', 'starts_at' => now(), 'ends_at' => null], weeks: 3);
        $copy = $this->restore($this->pack($this->course));
        $events = fn (Course $course) => CalendarEvent::where('course_id', $course->id)->orderBy('starts_at')->pluck('title')->all();
        $form = Livewire::actingAs(User::factory()->enrolledIn($copy, CourseRole::Teacher)->create())->test(EventForm::class);
        $id = CalendarEvent::where('course_id', $copy->id)->value('id');

        $form->dispatch('edit-event', id: $id)->set('title', 'Taken')->set('whole_series', true)->call('save')->assertHasNoErrors();
        $this->assertSame([['Lab', 'Lab', 'Lab'], ['Taken', 'Taken', 'Taken']], [$events($this->course), $events($copy)]);

        $form->dispatch('delete-event', id: $id)->set('whole_series', true)->call('delete')->assertHasNoErrors();
        $this->assertSame([['Lab', 'Lab', 'Lab'], []], [$events($this->course), $events($copy)]);
    }

    public function test_a_backup_with_code_in_the_id_of_an_answer_is_refused(): void
    {
        $this->forgedLesson();
        $path = $this->pack($this->course);

        $this->expectException(BadBackup::class);
        $this->restore($path);
    }

    public function test_an_id_that_is_already_there_is_printed_as_text_and_not_as_code(): void
    {
        [$lesson, $button, $question] = $this->forgedLesson();
        $survey = $this->activity('feedback');
        $item = $survey->feedback->items()->create(['type' => 'choice', 'prompt' => 'Pick', 'position' => 1, 'options' => [
            'style' => 'radio', 'horizontal' => false, 'choices' => array_map(fn (string $id) => ['id' => $id, 'text' => 'x'], [self::FORGED, 'b', 'c']),
        ]]);
        $this->actingAs($this->teacher);
        Attempts::start($lesson, $this->teacher);

        foreach ([
            'press' => Livewire::test(PlayLesson::class, ['activity' => $lesson])->assertSee('Go on'),
            'removeRow' => Livewire::test(PageForm::class, ['activity' => $lesson, 'page' => (string) $question]),
            'removeChoice' => Livewire::test(EditQuestions::class, ['activity' => $survey])->call('edit', $item->id),
        ] as $action => $page) {
            preg_match_all('/wire:click="('.$action.'\([^"]*)"/', $page->html(), $found);
            $this->assertNotEmpty($found[1], $action);

            foreach ($found[1] as $code) {
                // What the browser runs: one call with one text, whatever the id is.
                $this->assertMatchesRegularExpression("/^{$action}\('(?:[^'\\\\]|\\\\.)*'\)$/", html_entity_decode($code, ENT_QUOTES));
            }
        }
    }

    /** Each of these took from four seconds to minutes, for a file of a few kilobytes. */
    #[DataProvider('heavyCalendars')]
    public function test_a_small_calendar_file_cannot_keep_the_server_busy(string $events, int $found): void
    {
        $from = microtime(true);

        $this->assertCount($found, Ical::parse("BEGIN:VCALENDAR\n{$events}END:VCALENDAR", 'UTC'));
        $this->assertLessThan(2, microtime(true) - $from);
    }

    /** @return array<string, array{string, int}> */
    public static function heavyCalendars(): array
    {
        $at = fn (int $days) => now()->addDays($days)->format('Ymd\THis\Z');
        $event = fn (string $start, string $rule, string $more = '') => "BEGIN:VEVENT\nSUMMARY:x\nDTSTART:{$start}\nRRULE:{$rule}\n{$more}END:VEVENT\n";

        return [
            'old events that are over' => [str_repeat($event('19700102T000000Z', 'FREQ=DAILY;UNTIL='.$at(-370)), 4), 0],
            'a list of days that never ends' => [$event($at(-300), 'FREQ=DAILY;UNTIL='.$at(-200).';BYDAY='.str_repeat('XX,', 60000)), 0],
            'a long description on every repeat' => [$event($at(1), 'FREQ=DAILY', 'DESCRIPTION:'.str_repeat('\n', 100000)."\n"), 200],
        ];
    }

    public function test_a_calendar_that_takes_too_much_work_is_refused(): void
    {
        $event = "BEGIN:VEVENT\nDTSTART:19700102T000000Z\nRRULE:FREQ=DAILY;COUNT=5;BYDAY=XX\nEND:VEVENT\n";

        $this->expectException(ValidationException::class);
        Ical::parse("BEGIN:VCALENDAR\n".str_repeat($event, 3).'END:VCALENDAR', 'UTC');
    }

    public function test_an_old_repeat_keeps_its_days(): void
    {
        $this->travelTo('2026-03-11 12:00:00');
        $dates = fn (string $start, string $rule) => array_map(
            fn (array $event) => $event['starts_at']->setTimezone('Europe/Paris')->format('Y-m-d H:i'),
            Ical::parse("BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART;TZID=Europe/Paris:{$start}\nRRULE:{$rule}\nEND:VEVENT\nEND:VCALENDAR", 'UTC'),
        );

        // Every third week from Monday 5 January 1970, over many changes of the clock.
        $this->assertSame(['2025-03-17 09:00', '2025-04-07 09:00', '2025-04-28 09:00'], array_slice($dates('19700105T090000', 'FREQ=WEEKLY;INTERVAL=3'), 0, 3));
        $this->assertSame(['2025-03-12 23:30', '2025-03-14 23:30'], array_slice($dates('19700102T233000', 'FREQ=DAILY;INTERVAL=2'), 0, 2));
        $this->assertSame(['2025-05-31 09:00', '2025-08-31 09:00'], array_slice($dates('19800531T090000', 'FREQ=MONTHLY;INTERVAL=3'), 0, 2));
        $this->assertSame(['2025-03-12 09:00', '2026-03-12 09:00'], $dates('19800312T090000', 'FREQ=YEARLY'));
    }

    /** tests/dns.php answers for these names. */
    #[DataProvider('respelledNames')]
    public function test_a_name_that_curl_would_change_after_the_check_is_never_fetched(string $host, bool $sent): void
    {
        Http::fake(['*' => Http::response("BEGIN:VCALENDAR\nEND:VCALENDAR")]);

        Livewire::actingAs($this->student)->test(Imports::class)
            ->set('name', 'Trick')->set('source', "https://{$host}/x.ics")->call('add');

        Http::assertSentCount($sent ? 1 : 0);
    }

    /** @return array<string, array{string, bool}> */
    public static function respelledNames(): array
    {
        return [
            'an ordinary name' => ['calendar.example', true],
            'a percent code, which curl turns into a.calendar.example' => ['%61.calendar.example', false],
            'another alphabet, which curl turns into xn--4ca.calendar.example' => ['ä.calendar.example', false],
        ];
    }

    #[DataProvider('postsWithPictures')]
    public function test_an_email_does_not_load_a_picture_from_another_site(string $body): void
    {
        $forum = Activity::factory()->for($this->course)->forum()->create();
        $post = Discussions::start($forum, $this->member(), 'Look', $body)->posts()->sole();
        $sent = Mail::mailer()->getSymfonyTransport()->messages();
        $sent->splice(0);

        $this->student->notify(new PostPublished($post, mailNow: true));
        $this->student->notify(new ForumDigest(collect([$post]), full: true));

        $this->assertCount(2, $sent);

        foreach ($sent as $message) {
            $html = $message->getOriginalMessage()->getHtmlBody();
            $this->assertStringContainsString('Before', $html);
            $this->assertStringContainsString('After', $html);
            $this->assertStringNotContainsString('<img', $html);
        }
    }

    /** @return array<string, array{string}> */
    public static function postsWithPictures(): array
    {
        return [
            'a picture' => ["Before ![](https://pictures.example/p.gif)\n\n![A > \"map\"](//pictures.example/p.gif 'x')\n\nAfter"],
            // The email is Markdown too, and reads what follows an empty line once more.
            'a picture in an example of code' => ["Before\n\n```\nx\n\n![](https://pictures.example/p.gif)\n```\n\nAfter"],
        ];
    }

    /** @return array{Activity, int, int} a lesson whose first page has a forged button, and its question */
    private function forgedLesson(): array
    {
        $lesson = $this->activity('lesson');
        $button = Pages::add($lesson->lesson, null, ['type' => 'content', 'title' => 'Start', 'body' => 'x', 'answers' => [
            ['id' => self::FORGED, 'text' => 'Go on', 'jump' => 'next'] + Pages::row(),
        ]]);
        $question = Pages::add($lesson->lesson, $button, ['type' => 'choice', 'title' => 'Pick', 'body' => 'x', 'answers' => array_map(
            fn (string $id) => ['id' => $id, 'text' => 'x', 'points' => 1] + Pages::row(), [self::FORGED, 'b', 'c'],
        )]);

        return [$lesson->fresh(), $button->id, $question->id];
    }

    private function pack(Course $course): string
    {
        $path = Storage::disk('local')->path('course.zip');
        Writer::write($course, $path, people: true, files: true);

        return $path;
    }

    private function restore(string $path): Course
    {
        $archive = Archive::open($path);

        try {
            return Restorer::restore($archive, User::factory()->admin()->create(), [
                'title' => 'Copy', 'code' => Str::random(8), 'category_id' => Category::factory()->create()->id,
            ], true)[0];
        } finally {
            $archive->close();
        }
    }
}
