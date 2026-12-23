<?php

namespace Tests\Feature\Integration;

use App\Accounts\ExportPersonalData;
use App\Files\AllowedFile;
use App\Grades\GradeBook;
use App\Livewire\Courses\Catalogue;
use App\Models\Activity;
use App\Models\Choice;
use App\Models\Feedback;
use App\Models\FeedbackItem;
use App\Models\FeedbackResponse;
use App\Models\Workshop;
use App\Models\WorkshopSubmission;
use App\Notifications\Grades\MarkReleased;
use App\People\EnrolmentMethods;
use App\Settings\Settings;
use App\Support\LocalTime;
use App\Support\Preferences;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Date;
use Illuminate\Support\Facades\Validator;
use Livewire\Livewire;
use Tests\Feature\Access\AccessTestCase;

/** Settings and data of one part that other parts must follow. */
class PartsTogetherTest extends AccessTestCase
{
    public function test_a_course_can_lower_the_upload_limit_but_not_raise_it(): void
    {
        $fails = fn (UploadedFile $file) => Validator::make(['file' => $file], ['file' => [new AllowedFile($this->course)]])->fails();
        $file = UploadedFile::fake()->create('big.pdf', 2048, 'application/pdf');
        Settings::set('max_upload_mb', 10);

        $this->assertFalse($fails($file));
        $this->course->max_upload_mb = 1;
        $this->assertTrue($fails($file));

        Settings::set('max_upload_mb', 1);
        $this->course->max_upload_mb = 50;
        $this->assertTrue($fails($file));
    }

    public function test_plain_text_that_looks_like_an_email_is_still_text(): void
    {
        $text = "Date: Mon, 1 Jun 2026 10:00:00 +0000\nFrom: me@example.com\nSubject: Moon\n\nSeen.\n";
        file_put_contents($path = tempnam(sys_get_temp_dir(), 'mail'), $text);
        // Not a fake file: that takes its type from its name.
        $passes = fn (string $name) => Validator::make(['file' => new UploadedFile($path, $name, test: true)], ['file' => [new AllowedFile]])->passes();

        $this->assertTrue($passes('notes.txt'));
        $this->assertFalse($passes('notes.pdf'));
        unlink($path);
    }

    public function test_times_follow_the_site_zone_and_the_clock_a_person_chose(): void
    {
        $this->student->timezone = 'Asia/Tokyo';
        $moment = Date::parse('2026-06-01 13:05:00', 'UTC');
        $this->assertSame('1 Jun 2026, 22:05 JST', LocalTime::display($moment, $this->student));

        Preferences::set($this->student, 'calendar.time_format', '12');
        $this->assertSame('1 Jun 2026, 10:05 PM JST', LocalTime::display($moment, $this->student));

        Settings::set('timezone', 'UTC');
        Settings::set('force_timezone', true);
        $this->assertSame('1 Jun 2026, 1:05 PM UTC', LocalTime::display($moment, $this->student));
        $this->assertSame('2026-06-01 13:05:00', LocalTime::toUtc('2026-06-01T13:05', $this->student)->toDateTimeString());
    }

    public function test_an_assignment_can_keep_quiet_about_marks(): void
    {
        $activity = $this->activity('assignment');
        $item = GradeBook::itemFor($activity);
        $item->update(['is_visible' => true]);
        $this->assertTrue((new MarkReleased($item->fresh()))->shouldSend($this->student));

        $activity->assignment->update(['notify_students' => false]);
        $this->assertFalse((new MarkReleased($item->fresh()))->shouldSend($this->student));
    }

    public function test_the_catalogue_lists_courses_open_to_guests(): void
    {
        $page = fn () => Livewire::actingAs($this->people['other']->fresh())->test(Catalogue::class);
        $page()->assertDontSee($this->course->title);

        Settings::set('allow_guest_access', true);
        EnrolmentMethods::enable(EnrolmentMethods::all($this->course)->firstWhere('type', 'guest'), true);
        $page()->assertSee($this->course->title);
    }

    public function test_the_personal_data_file_has_what_someone_did_in_every_activity(): void
    {
        $make = function (string $type, string $model): Activity {
            $activity = Activity::factory()->for($this->course)->create(['type' => $type, 'title' => "The {$type}"]);
            $model::forceCreate(['activity_id' => $activity->id]);

            return $activity;
        };
        $survey = $make('feedback', Feedback::class);
        $item = FeedbackItem::create(['activity_id' => $survey->id, 'type' => 'text', 'prompt' => 'How was it?', 'position' => 0]);
        FeedbackResponse::create(['activity_id' => $survey->id, 'user_id' => $this->student->id, 'number' => 1, 'submitted_at' => now()])
            ->answers()->create(['feedback_item_id' => $item->id, 'value' => 'Good']);
        $choice = $make('choice', Choice::class);
        $choice->choice->options()->create(['text' => 'Monday', 'position' => 0])
            ->answers()->create(['activity_id' => $choice->id, 'user_id' => $this->student->id]);
        WorkshopSubmission::create(['activity_id' => $make('workshop', Workshop::class)->id, 'user_id' => $this->student->id, 'title' => 'My essay', 'body' => 'Text', 'submitted_at' => now()]);

        $data = json_decode(json_encode(ExportPersonalData::data($this->student)), true);

        $this->assertSame(['question' => 'How was it?', 'answer' => 'Good'], $data['feedback_answers'][0]['answers'][0]);
        $this->assertSame(['The choice', 'Monday'], [$data['choices'][0]['choice'], $data['choices'][0]['answer']]);
        $this->assertSame(['The workshop', 'My essay'], [$data['workshop_submissions'][0]['workshop'], $data['workshop_submissions'][0]['title']]);
        $this->assertSame([], json_decode(json_encode(ExportPersonalData::data($this->people['assistant'])), true)['feedback_answers']);
    }
}
