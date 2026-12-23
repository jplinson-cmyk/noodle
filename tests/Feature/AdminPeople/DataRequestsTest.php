<?php

namespace Tests\Feature\AdminPeople;

use App\Accounts\DataRequests as Requests;
use App\Accounts\ExportPersonalData;
use App\Livewire\Accounts\YourData;
use App\Livewire\Admin\People\DataRequests;
use App\Models\Cohort;
use App\Models\DataRequest;
use App\Models\File;
use App\Models\User;
use App\Notifications\Accounts\DataReady;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Queue;
use Illuminate\Support\Facades\Storage;
use Livewire\Livewire;
use Tests\TestCase;
use ZipArchive;

class DataRequestsTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        Notification::fake();
        Storage::fake('local');
    }

    public function test_someone_asks_for_their_data_and_downloads_it(): void
    {
        $user = User::factory()->create(['name' => 'Ann Example']);
        $admin = User::factory()->admin()->create();
        $this->actingAs($user)->get(route('account.data'))->assertOk();

        Livewire::test(YourData::class)->set('note', 'For my records')->call('send')->assertHasNoErrors()
            ->call('send')->assertHasErrors('type');
        $request = DataRequest::sole();
        $this->get(route('account.data.download', $request))->assertNotFound();

        Livewire::actingAs($admin)->test(DataRequests::class)->assertSee('Ann Example')->assertSee('For my records')
            ->call('approve', $request->id)->assertHasNoErrors();
        $request->refresh();
        $this->assertSame('complete', $request->status);
        Notification::assertSentTo($user, DataReady::class);

        $zip = new ZipArchive;
        $this->assertTrue($zip->open(Storage::disk('local')->path($request->path)));
        $data = json_decode($zip->getFromName('data.json'), true);
        $zip->close();
        $this->assertSame('Ann Example', $data['account']['name']);
        $this->assertStringNotContainsString($user->password, json_encode($data));

        // Not even an administrator may take somebody else's copy.
        $this->actingAs($admin)->get(route('account.data.download', $request))->assertNotFound();
        $this->actingAs($user)->get(route('account.data.download', $request))->assertOk()->assertDownload();

        $this->travel(Requests::DAYS + 1)->days();
        Requests::expire();
        $this->assertSame('expired', $request->fresh()->status);
        $this->assertSame([], Storage::disk('local')->allFiles('exports'));
        $this->get(route('account.data.download', $request))->assertNotFound();
    }

    public function test_approving_an_erase_request_erases_what_this_module_keeps(): void
    {
        $user = User::factory()->create(['name' => 'Ann Example']);
        $user->forceFill(['two_factor_secret' => encrypt('x'), 'two_factor_confirmed_at' => now()])->save();
        Cohort::factory()->create()->members()->attach($user);
        $picture = File::factory()->create(['attachable_type' => 'user', 'attachable_id' => $user->id, 'collection' => 'avatar', 'uploaded_by' => $user->id]);
        $user->forceFill(['avatar_file_id' => $picture->id])->save();
        $export = Requests::open($user, 'export', $user, 'Call me on 01234');
        Requests::approve($export, $admin = User::factory()->admin()->create());
        $erase = Requests::open($user, 'erase', $user, null);

        Livewire::actingAs($admin)->test(DataRequests::class)->call('approve', $erase->id)->assertHasNoErrors();

        $user->refresh();
        $this->assertNotNull($user->erased_at);
        $this->assertNull($user->two_factor_secret);
        $this->assertSame(0, $user->cohorts()->count());
        $this->assertNull($user->avatar_file_id);
        $this->assertNull($picture->fresh());
        $this->assertNull($export->fresh()->note);
        $this->assertSame([], Storage::disk('local')->allFiles('exports'));
        $this->assertSame('complete', $erase->fresh()->status);
    }

    public function test_the_last_administrator_cannot_be_erased_through_a_request(): void
    {
        $admin = User::factory()->admin()->create();
        $request = Requests::open($admin, 'erase', $admin, null);

        Livewire::actingAs($admin)->test(DataRequests::class)->call('approve', $request->id)->assertForbidden();

        $this->assertNull($admin->fresh()->erased_at);
        $this->assertSame('pending', $request->fresh()->status);
    }

    public function test_an_admin_adds_and_rejects_a_request_and_others_cannot(): void
    {
        $user = User::factory()->create();
        $page = Livewire::actingAs(User::factory()->admin()->create())->test(DataRequests::class);
        $page->set('email', 'nobody@example.com')->call('add')->assertHasErrors('email');
        $page->set('email', $user->email)->set('type', 'erase')->call('add')->assertHasNoErrors();

        $request = DataRequest::sole();
        $page->call('reject', $request->id)->call('approve', $request->id);
        $this->assertSame('rejected', $request->fresh()->status);
        $this->assertNull($user->fresh()->erased_at);

        Livewire::actingAs(User::factory()->manager()->create())->test(DataRequests::class)->assertForbidden();
    }

    public function test_an_admin_can_try_a_copy_again_that_never_finished(): void
    {
        Queue::fake();
        $user = User::factory()->create();
        $admin = User::factory()->admin()->create();
        $request = Requests::open($user, 'export', $user, null);
        $page = Livewire::actingAs($admin)->test(DataRequests::class)->call('approve', $request->id);
        Queue::assertPushed(ExportPersonalData::class, 1);

        // Still busy: nothing to press, and a second approval does nothing.
        $page->assertDontSee('Try again')->call('approve', $request->id);
        Queue::assertPushed(ExportPersonalData::class, 1);

        $this->travel(DataRequest::STALLED_MINUTES + 1)->minutes();
        $page->call('$refresh')->assertSee('Try again')->call('approve', $request->id);
        Queue::assertPushed(ExportPersonalData::class, 2);

        $this->travel(DataRequest::STALLED_MINUTES + 1)->minutes();
        $page->call('reject', $request->id);
        $this->assertSame('rejected', $request->fresh()->status);

        // The job that was lost turns up after all: it must not bring the request back or leave a file behind.
        (new ExportPersonalData($request->fresh()))->handle();
        $this->assertSame('rejected', $request->fresh()->status);
        $this->assertSame([], Storage::disk('local')->allFiles('exports'));
        Requests::open($user, 'export', $user, null);
    }
}
