<?php

namespace Tests\Feature\Resources;

use App\Activities\ActivityTypes;
use App\Content\Outline;
use App\Livewire\Resources\LabelView;
use App\Models\Activity;
use Illuminate\Http\UploadedFile;
use Livewire\Livewire;

class LabelTest extends ResourcesTestCase
{
    private function printed(Activity $activity): string
    {
        return (string) $this->actingAs($this->person('student'))->view(ActivityTypes::get('label')->inlineView(), ['activity' => $activity->fresh()]);
    }

    public function test_text_and_media_are_printed_on_the_course_page(): void
    {
        $this->add('label')->set('intro', 'Read **this** first <script>alert(1)</script>')
            ->set('settings.image', UploadedFile::fake()->image('reef.png'))->set('settings.image_alt', 'A reef')
            ->set('settings.media', UploadedFile::fake()->create('whale.mp3', 10, 'audio/mpeg'))
            ->call('save')->assertHasNoErrors();

        $activity = Activity::sole();
        $image = $activity->files()->firstWhere('collection', 'content');
        $sound = $activity->files()->firstWhere('collection', 'media');
        $html = $this->printed($activity);

        $this->assertTrue(ActivityTypes::get('label')->showsInline());
        $this->assertStringContainsString('<strong>this</strong>', $html);
        $this->assertStringNotContainsString('<script>', $html);
        $this->assertStringContainsString('src="/files/'.$image->id.'"', $html);
        $this->assertStringContainsString('<audio src="'.route('files.play', $sound).'"', $html);
        $this->get(route('courses.show', $this->course))->assertOk()->assertSee('<strong>this</strong>', false);
    }

    public function test_it_needs_some_content(): void
    {
        $this->add('label')->call('save')->assertHasErrors('intro');
        $this->assertSame(0, Activity::count());

        $this->add('label')->set('settings.media', UploadedFile::fake()->create('notes.pdf', 10, 'application/pdf'))->call('save')->assertHasErrors('settings.media');
        $this->add('label')->set('settings.media', UploadedFile::fake()->create('whale.mp3', 10, 'audio/mpeg'))->call('save')->assertHasNoErrors();

        $this->edit(Activity::sole())->set('settings.remove_media', true)->call('save')->assertHasErrors('intro');
        $this->assertSame(1, Activity::sole()->files()->count());

        $this->edit(Activity::sole())->set('settings.remove_media', true)->set('intro', 'Words')->call('save')->assertHasNoErrors();
        $this->assertSame(0, Activity::sole()->files()->count());
    }

    public function test_its_name_is_optional_and_follows_the_text(): void
    {
        $this->add('label')->set('title', '')->set('intro', 'Read **this** first')->call('save')->assertHasNoErrors();
        $this->assertSame('Read this first', Activity::sole()->title);

        $this->edit(Activity::sole())->assertSet('title', '')->set('intro', 'Read that')->call('save')->assertHasNoErrors();
        $this->assertSame('Read that', Activity::sole()->title);

        $this->edit(Activity::sole())->set('title', 'Welcome')->call('save')->assertHasNoErrors();
        $this->edit(Activity::sole())->assertSet('title', 'Welcome');

        $this->add('page')->set('title', '')->set('settings.body', 'x')->call('save')->assertHasErrors('title');
    }

    public function test_its_address_leads_to_the_course_page(): void
    {
        $activity = $this->activity('label', ['intro' => 'Hello']);

        $this->actingAs($this->person('student'))->get(route('activities.show', $activity))
            ->assertRedirect(route('courses.show', $this->course).'#activity-'.$activity->id);
        $activity->update(['is_visible' => false]);
        $this->get(route('activities.show', $activity))->assertNotFound();
        Livewire::test(LabelView::class, ['activity' => $activity->fresh()])->assertNotFound();
    }

    public function test_it_cannot_be_completed_by_opening_it(): void
    {
        $this->add('label')->set('intro', 'Hello')->set('completion_rule', 'viewed')->call('save')->assertHasErrors('completion_rule');
    }

    public function test_a_copy_points_at_its_own_picture(): void
    {
        $this->add('label')->set('settings.image', UploadedFile::fake()->image('reef.png'))->set('settings.image_alt', 'A reef')->call('save')->assertHasNoErrors();
        $activity = Activity::sole();

        $copy = Outline::duplicate($activity);

        $this->assertSame('![A reef](/files/'.$copy->files()->sole()->id.')', $copy->intro);
        $this->assertSame('![A reef](/files/'.$activity->files()->sole()->id.')', $activity->fresh()->intro);
    }
}
