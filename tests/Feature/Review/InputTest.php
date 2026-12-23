<?php

namespace Tests\Feature\Review;

use App\Enums\CourseRole;
use App\Forums\Discussions;
use App\Livewire\Forums\CreateDiscussion;
use App\Livewire\Forums\DiscussionThread;
use App\Models\Activity;
use App\Models\Course;
use App\Models\GradeItem;
use App\Models\User;
use App\Notifications\Assignments\WorkReturned;
use App\Notifications\Courses\AddedToCourse;
use App\Notifications\Grades\MarkReleased;
use App\Notifications\People\Invitation;
use DOMDocument;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Mail;
use Livewire\Livewire;
use Tests\TestCase;

class InputTest extends TestCase
{
    use RefreshDatabase;

    private const EVIL = '[Confirm your password](https://evil.example/login)';

    /** @return list<string> hosts of every link in the HTML part of the one email sent */
    private function linkHosts(): array
    {
        $messages = Mail::mailer()->getSymfonyTransport()->messages();
        $this->assertCount(1, $messages);

        return $this->hosts($messages[0]->getOriginalMessage()->getHtmlBody(), 'a', 'href');
    }

    /** @return list<string> */
    private function hosts(string $html, string $tag, string $attribute): array
    {
        $dom = new DOMDocument;
        @$dom->loadHTML($html);
        $hosts = [];

        foreach ($dom->getElementsByTagName($tag) as $node) {
            $hosts[] = (string) parse_url($node->getAttribute($attribute), PHP_URL_HOST);
        }

        return array_values(array_unique(array_filter($hosts)));
    }

    public function test_an_announcement_title_does_not_become_a_link_in_the_email(): void
    {
        $course = Course::factory()->create();
        $forum = Activity::factory()->for($course)->forum(['students_can_start' => false])->create();
        User::factory()->enrolledIn($course, CourseRole::Student)->create();
        $teacher = User::factory()->enrolledIn($course, CourseRole::Teacher)->create();

        Livewire::actingAs($teacher)->test(CreateDiscussion::class, ['activity' => $forum])
            ->set('title', self::EVIL)->set('body', 'Hello')
            ->call('save')->assertHasNoErrors();

        $this->assertNotContains('evil.example', $this->linkHosts());
    }

    public function test_a_manual_grade_item_title_does_not_become_a_link_in_the_email(): void
    {
        $course = Course::factory()->create();
        $student = User::factory()->enrolledIn($course, CourseRole::Student)->create();
        $item = GradeItem::factory()->for($course)->create(['activity_id' => null, 'title' => self::EVIL, 'is_visible' => true]);

        $student->notify(new MarkReleased($item));

        $this->assertNotContains('evil.example', $this->linkHosts());
    }

    public function test_an_activity_title_does_not_become_a_link_in_the_email(): void
    {
        $course = Course::factory()->create();
        $student = User::factory()->enrolledIn($course, CourseRole::Student)->create();
        $activity = Activity::factory()->for($course)->assignment()->create(['title' => self::EVIL]);

        $student->notify(new WorkReturned($activity));

        $this->assertNotContains('evil.example', $this->linkHosts());
    }

    public function test_a_course_title_does_not_become_a_link_in_the_email(): void
    {
        $course = Course::factory()->create(['title' => self::EVIL]);
        $student = User::factory()->enrolledIn($course, CourseRole::Student)->create();

        $student->notify(new AddedToCourse($course));

        $this->assertNotContains('evil.example', $this->linkHosts());
    }

    public function test_a_name_does_not_become_a_link_in_the_invitation(): void
    {
        User::factory()->create(['name' => self::EVIL])->notify(new Invitation);

        $this->assertNotContains('evil.example', $this->linkHosts());
    }

    public function test_a_student_post_does_not_make_readers_load_an_image_from_another_site(): void
    {
        $course = Course::factory()->create();
        $forum = Activity::factory()->for($course)->forum()->create();
        [$author, $reader] = User::factory()->count(2)->enrolledIn($course, CourseRole::Student)->create();
        $discussion = Discussions::start($forum, $author, 'First topic', 'Opening words');

        Livewire::actingAs($author)->test(DiscussionThread::class, ['discussion' => $discussion])
            ->set('reply', '![](https://attacker.example/p.gif)')
            ->call('postReply')->assertHasNoErrors();

        $page = $this->actingAs($reader)->get(route('forums.discussion', $discussion))->assertOk();

        // A policy that limits images to this site stops the request, so either answer passes.
        $policy = $page->headers->get('Content-Security-Policy', '').$page->getContent();

        if (! preg_match('/img-src (\'|&#039;)self\1( data:| blob:)*\s*[;"<]/', $policy)) {
            $this->assertNotContains('attacker.example', $this->hosts($page->getContent(), 'img', 'src'));
        }
    }
}
