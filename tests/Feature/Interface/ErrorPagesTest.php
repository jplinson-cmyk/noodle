<?php

namespace Tests\Feature\Interface;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Route;
use PHPUnit\Framework\Attributes\TestWith;
use Tests\TestCase;

class ErrorPagesTest extends TestCase
{
    use RefreshDatabase;

    #[TestWith([403, 'You cannot open this page'])]
    #[TestWith([404, 'Page not found'])]
    #[TestWith([419, 'This page was open too long'])]
    #[TestWith([429, 'Too many tries'])]
    #[TestWith([500, 'Something went wrong'])]
    #[TestWith([503, 'Back soon'])]
    public function test_errors_are_explained_and_lead_back_to_the_dashboard(int $status, string $heading): void
    {
        Route::get('/error-page-test', fn () => abort($status, 'Internal detail'));

        $this->get('/error-page-test')->assertStatus($status)
            ->assertSee($heading)->assertSee(route('dashboard'))->assertDontSee('Internal detail');
    }

    public function test_an_address_that_does_not_exist_keeps_the_top_bar_for_people_who_are_signed_in(): void
    {
        $this->get('/no/such/page')->assertNotFound()->assertSee('Page not found')->assertDontSee(route('my.courses'));
        $this->actingAs(User::factory()->create())->get('/no/such/page')->assertNotFound()->assertSee('Page not found')->assertSee(route('my.courses'));
    }
}
