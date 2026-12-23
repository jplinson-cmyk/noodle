<?php

namespace Tests\Feature\Assignments;

use App\Activities\ActivityTypes;
use App\Assignments\Roster;
use App\Livewire\Assignments\SubmissionComments;
use App\Models\Grade;
use Illuminate\Validation\ValidationException;
use Livewire\Livewire;

/** Anonymous submissions: staff see numbers until a teacher reveals the names. */
class AnonymousTest extends AssignmentTestCase
{
    protected function setUp(): void
    {
        parent::setUp();

        $this->activity->assignment->update(['blind' => true]);
        $this->activity->gradeItem->update(['is_visible' => true]);
    }

    public function test_no_staff_page_gives_a_name_or_a_user_id_away(): void
    {
        $sent = $this->sent();
        $key = $this->key();

        foreach ([$this->listing(), $this->listing()->set('quick', true), $this->marking($sent), $this->grader($key)] as $page) {
            $page->assertSee("Participant $key")->assertDontSee('Ada First')->assertDontSee($this->student->email);
            $this->assertStringNotContainsString('Ada', json_encode($page->snapshot['data']));
        }

        $this->listing()->assertDontSeeHtml('wire:key="student-'.$this->student->id.'"')->assertDontSee('Grant extension');
        $this->grader($this->student)->assertNotFound();

        Livewire::actingAs($this->student)->test(SubmissionComments::class, ['submission' => $sent])->set('comment', 'Hello')->call('add');
        Livewire::actingAs($this->teacher)->test(SubmissionComments::class, ['submission' => $sent])->assertSee("Participant $key")->assertDontSee('Ada First');

        $zip = $this->actingAs($this->teacher)->get(route('assignments.download', $this->activity))->assertOk();
        $this->assertStringNotContainsString('ada', strtolower(file_get_contents($zip->baseResponse->getFile()->getPathname())));
    }

    public function test_marks_wait_until_a_teacher_reveals_the_names(): void
    {
        $sent = $this->sent();
        $this->marking($sent)->set('points', '81')->set('feedback', 'Good')->call('save')->assertHasNoErrors();

        $this->assertSame(0, Grade::whereNotNull('points')->count());
        // Without the tags, because the random ids in them can hold the same digits.
        $this->assertStringNotContainsString('81', strip_tags($this->home()->assertSee('Not graded')->html()));

        $this->listing($this->assistant)->assertDontSee('Reveal student names')->call('revealNames')->assertForbidden();
        $this->listing()->assertSee('Reveal student names')->call('revealNames')->assertSee('Ada First');

        $this->assertEquals(81, Grade::sole()->points);
        $this->assertSame($this->teacher->id, Grade::sole()->graded_by);
        $this->home()->assertSee('81');
        $this->listing()->call('revealNames')->assertNotFound();
    }

    public function test_an_extension_needs_a_name(): void
    {
        $this->listing()->call('editExtension', $this->key())->assertForbidden();
    }

    public function test_it_cannot_change_once_work_exists(): void
    {
        $this->sent();
        $type = ActivityTypes::get('assignment');

        $this->expectException(ValidationException::class);
        $type->save($this->activity->fresh(), ['blind' => false] + $type->load($this->activity->fresh()));
    }

    private function key(): string
    {
        return Roster::for($this->activity->fresh(), $this->teacher)->first(fn ($row) => $row->student->is($this->student))->key;
    }
}
