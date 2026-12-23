<?php

namespace Database\Factories;

use App\Enums\CourseRole;
use App\Enums\SiteRole;
use App\Models\Course;
use App\Models\Enrolment;
use App\Models\User;
use Illuminate\Database\Eloquent\Factories\Factory;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;

/**
 * @extends Factory<User>
 */
class UserFactory extends Factory
{
    /**
     * The current password being used by the factory.
     */
    protected static ?string $password;

    /**
     * Define the model's default state.
     *
     * @return array<string, mixed>
     */
    public function definition(): array
    {
        return [
            'name' => fake()->name(),
            'email' => fake()->unique()->safeEmail(),
            'email_verified_at' => now(),
            'password' => static::$password ??= Hash::make('password'),
            'remember_token' => Str::random(10),
        ];
    }

    /**
     * Indicate that the model's email address should be unverified.
     */
    public function unverified(): static
    {
        return $this->state(fn (array $attributes) => [
            'email_verified_at' => null,
        ]);
    }

    public function admin(): static
    {
        return $this->state(['site_role' => SiteRole::Admin]);
    }

    public function manager(): static
    {
        return $this->state(['site_role' => SiteRole::Manager]);
    }

    public function suspended(): static
    {
        return $this->state(['suspended_at' => now()]);
    }

    /** User::factory()->enrolledIn($course, CourseRole::Teacher)->create() */
    public function enrolledIn(Course $course, CourseRole $role = CourseRole::Student): static
    {
        return $this->afterCreating(
            fn (User $user) => Enrolment::factory()->for($user)->for($course)->create(['role' => $role])
        );
    }
}
