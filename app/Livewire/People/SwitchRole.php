<?php

namespace App\Livewire\People;

use App\Models\Course;
use App\People\RoleSwitch;
use Illuminate\Contracts\View\View;
use Illuminate\Support\Facades\Auth;
use Livewire\Attributes\Locked;
use Livewire\Attributes\Title;
use Livewire\Component;

/** See the course the way another role sees it. */
#[Title('Switch role')]
class SwitchRole extends Component
{
    #[Locked]
    public Course $course;

    public function mount(Course $course): void
    {
        $this->authorize('switchRole', $course);

        $this->course = $course;
    }

    public function start(string $role): void
    {
        $this->authorize('switchRole', $this->course);
        abort_unless(in_array($role, RoleSwitch::ROLES, true), 422);

        RoleSwitch::start($this->course, $role);

        $this->redirectRoute('courses.show', $this->course, navigate: true);
    }

    public function stop(): void
    {
        $this->authorize('switchRole', $this->course);

        RoleSwitch::stop($this->course);

        $this->redirectRoute('courses.show', $this->course, navigate: true);
    }

    public function render(): View
    {
        $this->authorize('switchRole', $this->course);

        return view('livewire.people.switch-role', ['current' => RoleSwitch::current(Auth::user(), $this->course)])
            ->layoutData(['course' => $this->course]);
    }
}
