from linkcnv.control.state_machine import Event, State, StateMachine


def test_normal_flow():
    sm = StateMachine()
    assert sm.fire(Event.ready) == State.idle
    assert sm.fire(Event.start) == State.running
    assert sm.fire(Event.stop) == State.idle
    assert sm.fire(Event.manual) == State.manual
    assert sm.fire(Event.start) is None
    assert sm.fire(Event.auto) == State.idle


def test_estop_from_anywhere_and_reset():
    for st in State:
        sm = StateMachine(); sm.state = st
        if st == State.estop:
            assert sm.fire(Event.estop) is None
        else:
            assert sm.fire(Event.estop) == State.estop
    sm = StateMachine(); sm.state = State.estop
    assert sm.fire(Event.start) is None
    assert sm.fire(Event.reset) == State.idle


def test_fault_not_overriding_estop():
    sm = StateMachine(); sm.state = State.estop
    assert sm.fire(Event.fault) is None
    sm.state = State.running
    assert sm.fire(Event.fault) == State.fault
    assert sm.fire(Event.reset) == State.idle
