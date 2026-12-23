<?php

namespace Tests\Feature\AdminPeople;

use App\Enums\SiteRole;
use App\Livewire\Admin\People\UploadUsers;
use App\Models\AuditEvent;
use App\Models\Cohort;
use App\Models\ProfileField;
use App\Models\User;
use App\Notifications\People\Invitation;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Notification;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use RuntimeException;
use Tests\TestCase;

class UploadUsersTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        Notification::fake();
    }

    private function upload(string $csv): Testable
    {
        return Livewire::test(UploadUsers::class)->set('file', UploadedFile::fake()->createWithContent('people.csv', $csv));
    }

    private function finish(Testable $page): Testable
    {
        $page->call('start');

        // Bounded, because an upload that never ends is one of the things that can go wrong.
        for ($i = 0; $i < 30 && $page->get('step') === 'running'; $i++) {
            $page->call('importNext');
        }

        return $page;
    }

    public function test_people_are_added_after_a_preview(): void
    {
        $this->actingAs(User::factory()->admin()->create());
        $existing = User::factory()->create(['email' => 'here@example.com', 'name' => 'Old Name']);
        $cohort = Cohort::factory()->create(['name' => 'Year 10']);
        ProfileField::factory()->create(['shortname' => 'house', 'type' => 'text']);

        $rows = "\xEF\xBB\xBFemail;firstname;lastname;role;timezone;cohort;profile_field_house\n"
            ."Ann@Example.com;Ann;\"Ex;ample\";manager;Europe/London;Year 10;Red\n"
            ."here@example.com;New;Name;;;;\n"
            ."ann@example.com;Ann;Again;;;;\n"
            ."not-an-address;No;Body;;;;\n"
            ."cohort@example.com;No;Cohort;;;Year 99;\n";

        for ($i = 0; $i < 12; $i++) {
            $rows .= "many{$i}@example.com;Many;{$i};;;;\n";
        }

        $page = $this->upload($rows)->set('delimiter', ';')->call('preview')->assertHasNoErrors()
            ->assertSet('step', 'preview')->assertSet('counts', ['add' => 13, 'update' => 0, 'skip' => 1, 'error' => 3]);
        $this->assertSame(0, User::where('email', 'ann@example.com')->count());

        $this->finish($page)->assertSet('step', 'done')->assertSet('counts', ['add' => 13, 'update' => 0, 'skip' => 1, 'error' => 3]);

        $ann = User::where('email', 'ann@example.com')->sole();
        $this->assertSame('Ann Ex;ample', $ann->name);
        $this->assertSame(SiteRole::Manager, $ann->site_role);
        $this->assertSame('Europe/London', $ann->timezone);
        $this->assertTrue($ann->cohorts->contains($cohort));
        $this->assertSame('Red', $ann->profileValues()->sole()->value);
        $this->assertSame('Old Name', $existing->fresh()->name);
        Notification::assertSentTo($ann, Invitation::class);
        Notification::assertCount(13);
        $this->assertTrue(AuditEvent::where('name', 'users.uploaded')->exists());
    }

    public function test_an_admin_updates_existing_people(): void
    {
        $this->actingAs(User::factory()->admin()->create());
        $person = User::factory()->create(['email' => 'here@example.com', 'timezone' => 'Europe/Paris']);

        $this->finish($this->upload("email,name,timezone,suspended\nhere@example.com,New Name,,1\nnew@example.com,Not Added,,\n")
            ->set('type', 'update')->call('preview'))
            ->assertSet('counts', ['add' => 0, 'update' => 1, 'skip' => 1, 'error' => 0]);

        $person->refresh();
        $this->assertSame('New Name', $person->name);
        $this->assertSame('Europe/Paris', $person->timezone);
        $this->assertNotNull($person->suspended_at);
        $this->assertFalse(User::where('email', 'new@example.com')->exists());
    }

    public function test_a_file_with_the_wrong_columns_is_refused(): void
    {
        $this->actingAs(User::factory()->admin()->create());

        foreach (["name\nAnn\n", "email,name,password\na@example.com,Ann,secret\n", "email,name\n", "email,email,name\na@example.com,b@example.com,Ann\n"] as $csv) {
            $this->upload($csv)->call('preview')->assertHasErrors('file')->assertSet('step', 'choose');
        }
    }

    public function test_a_manager_adds_members_but_cannot_hand_out_roles_or_change_accounts(): void
    {
        $this->actingAs(User::factory()->manager()->create());
        $admin = User::factory()->admin()->create(['email' => 'boss@example.com', 'name' => 'Boss']);

        $page = $this->upload("email,name,role\none@example.com,One,admin\ntwo@example.com,Two,\nboss@example.com,Fool,member\n");
        $page->set('role', 'admin')->call('preview')->assertHasErrors('role');

        $this->finish($page->set('role', 'member')->set('type', 'both')->call('preview'))
            ->assertSet('counts', ['add' => 1, 'update' => 0, 'skip' => 0, 'error' => 2]);

        $this->assertFalse(User::where('email', 'one@example.com')->exists());
        $this->assertSame(SiteRole::Member, User::where('email', 'two@example.com')->sole()->site_role);
        $this->assertSame('Boss', $admin->fresh()->name);
        $this->assertSame(SiteRole::Admin, $admin->fresh()->site_role);
    }

    public function test_choices_changed_after_the_preview_are_ignored(): void
    {
        $this->actingAs(User::factory()->admin()->create());
        $page = $this->upload("email,name\none@example.com,One\ntwo@example.com,Two\n")->call('preview');

        $page->set('delimiter', ';')->set('type', 'update')->set('role', 'admin')
            ->set('file', UploadedFile::fake()->createWithContent('other.csv', "email,name\nother@example.com,Other\n"));
        $this->finish($page)->assertSet('counts', ['add' => 2, 'update' => 0, 'skip' => 0, 'error' => 0]);

        $this->assertSame(SiteRole::Member, User::where('email', 'one@example.com')->sole()->site_role);
        $this->assertFalse(User::where('email', 'other@example.com')->exists());
    }

    public function test_one_account_that_cannot_be_made_does_not_stop_the_others(): void
    {
        $this->actingAs(User::factory()->admin()->create());
        User::creating(fn (User $user) => $user->email === 'one@example.com' ? throw new RuntimeException('Broken') : null);

        $page = $this->upload("email,name\none@example.com,One\ntwo@example.com,Two\n")->call('preview');

        $this->finish($page)->assertSet('step', 'done')->assertSet('counts', ['add' => 1, 'update' => 0, 'skip' => 0, 'error' => 1]);
        $this->assertTrue(User::where('email', 'two@example.com')->exists());
    }

    public function test_an_upload_that_cannot_go_on_stops_and_says_so(): void
    {
        $this->actingAs(User::factory()->admin()->create());
        $cohort = Cohort::factory()->create();
        $page = $this->upload("email,name\none@example.com,One\n")->set('cohort', (string) $cohort->id)->call('preview')->call('start');
        $cohort->delete();

        $page->call('importNext')->assertSet('step', 'done')->assertSee('stopped');
        $this->assertFalse(User::where('email', 'one@example.com')->exists());
    }

    public function test_a_long_list_of_problems_is_not_sent_to_the_page_again_and_again(): void
    {
        $this->actingAs(User::factory()->admin()->create());
        $rows = implode('', array_map(fn (int $i) => "bad{$i},Name\n", range(1, 150)));
        $page = $this->upload("email,name\n".$rows)->call('preview')->assertSet('counts.error', 150);
        $this->assertCount(100, $page->get('refused'));

        $this->finish($page);
        $this->assertCount(100, $page->get('refused'));
        $page->call('downloadProblems')->assertFileDownloaded('upload-problems.csv');
        $this->assertStringContainsString('bad150', base64_decode($page->effects['download']['content']));
    }

    public function test_people_can_be_added_without_an_invitation(): void
    {
        $this->actingAs(User::factory()->admin()->create());

        $this->finish($this->upload("email,name\none@example.com,One\n")->set('invite', false)->call('preview'))
            ->assertSet('counts.add', 1)->assertSee('No invitations were sent');

        $this->assertFalse(User::where('email', 'one@example.com')->sole()->hasVerifiedEmail());
        Notification::assertNothingSent();
    }

    public function test_two_rows_cannot_give_the_same_answer_to_a_field_with_different_answers(): void
    {
        $this->actingAs(User::factory()->admin()->create());
        ProfileField::factory()->create(['shortname' => 'number', 'unique_values' => true]);

        $this->finish($this->upload("email,name,profile_field_number\none@example.com,One,A1\ntwo@example.com,Two,A1\nthree@example.com,Three,\n")->call('preview'))
            ->assertSet('counts', ['add' => 2, 'update' => 0, 'skip' => 0, 'error' => 1]);

        $this->assertFalse(User::where('email', 'two@example.com')->exists());
    }
}
