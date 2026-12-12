using Bunit;
using Harborline.UIAdapters.Blazor.Components.Forms;
using Microsoft.AspNetCore.Components;
using Xunit;

namespace Harborline.UIAdapters.Blazor.Tests;

public sealed class RadioGroupTests : BunitContext
{
    private static readonly IReadOnlyList<HarborlineRadioOption> Options =
    [new("monthly", "Monthly"), new("quarterly", "Quarterly", "Four times a year"), new("annual", "Annual", Disabled: true)];

    [Fact]
    public void NativeOptionsPreserveSelectionDescriptionAndDisabledState()
    {
        string? next = null;
        var cut = Render<HarborlineRadioGroup>(p => p.Add(x => x.Name, "billing").Add(x => x.Value, "monthly")
            .Add(x => x.Options, Options).Add(x => x.Orientation, RadioGroupOrientation.Horizontal)
            .Add(x => x.ValueChanged, value => next = value));
        Assert.Equal("radiogroup", cut.Find("[role=radiogroup]").GetAttribute("role"));
        Assert.Equal(3, cut.FindAll("input[type=radio]").Count);
        cut.Find("input[value=quarterly]").Change(true);
        Assert.Equal("quarterly", next);
        cut.Find("input[value=annual]").Change(true);
        Assert.Equal("quarterly", next);
        Assert.Contains("Four times a year", cut.Markup);
    }

    [Fact]
    public void CurrentOptionReselectionIsSeparateFromChange()
    {
        var changes = new List<string>();
        var reselections = new List<string>();
        var cut = Render<HarborlineRadioGroup>(p => p.Add(x => x.Name, "billing").Add(x => x.Value, "monthly")
            .Add(x => x.Options, Options).Add(x => x.ValueChanged, value => changes.Add(value))
            .Add(x => x.OnReselect, value => reselections.Add(value)));
        cut.Find("input[value=monthly]").Click();
        Assert.Equal(new[] { "monthly" }, reselections);
        Assert.Empty(changes);
        cut.Find("input[value=quarterly]").Click();
        cut.Find("input[value=quarterly]").Change(true);
        Assert.Equal(new[] { "quarterly" }, changes);
        Assert.Single(reselections);
    }

    [Fact]
    public void DisabledCurrentOptionDoesNotReselect()
    {
        var reselections = new List<string>();
        var cut = Render<HarborlineRadioGroup>(p => p.Add(x => x.Name, "billing").Add(x => x.Value, "monthly")
            .Add(x => x.Disabled, true).Add(x => x.Options, Options).Add(x => x.OnReselect, value => reselections.Add(value)));
        cut.Find("input[value=monthly]").Click();
        Assert.Empty(reselections);
        Assert.Equal("true", cut.Find("[role=radiogroup]").GetAttribute("data-hl-disabled"));
    }

    [Fact]
    public void SelectedDisabledOptionDoesNotInvokeEitherCallback()
    {
        var changes = new List<string>();
        var reselections = new List<string>();
        var cut = Render<HarborlineRadioGroup>(p => p.Add(x => x.Name, "billing").Add(x => x.Value, "annual")
            .Add(x => x.Options, Options).Add(x => x.ValueChanged, value => changes.Add(value))
            .Add(x => x.OnReselect, value => reselections.Add(value)));
        var annual = cut.Find("input[value=annual]");
        Assert.True(annual.HasAttribute("checked"));
        Assert.True(annual.HasAttribute("disabled"));
        annual.Click();
        annual.Change(true);
        Assert.Empty(changes);
        Assert.Empty(reselections);
    }

    [Fact]
    public void MarkupAssociatesDistinctOptionsAndDescriptionsAcrossGroups()
    {
        var first = Render<HarborlineRadioGroup>(p => p.Add(x => x.Name, "billing").Add(x => x.Options, Options));
        var second = Render<HarborlineRadioGroup>(p => p.Add(x => x.Name, "billing").Add(x => x.Options, Options));
        var control = first.Find("input[value=quarterly]");
        var id = control.GetAttribute("id");
        Assert.False(string.IsNullOrEmpty(id));
        Assert.Equal(id, control.ParentElement!.GetAttribute("for"));
        Assert.Equal("Quarterly", control.GetAttribute("aria-label"));
        Assert.Equal(id + "-description", control.GetAttribute("aria-describedby"));
        Assert.Equal(id + "-description", first.Find(".hl-radio-group__description").Id);
        Assert.NotEqual(id, second.Find("input[value=quarterly]").Id);
        Assert.Equal("vertical", first.Find("[role=radiogroup]").GetAttribute("data-hl-orientation"));
        Assert.False(first.Find("[role=radiogroup]").HasAttribute("aria-orientation"));
    }

    // RadioGroup interface rev 1: FormField metadata is inherited, with caller-owned labels taking precedence.
    [Theory]
    [InlineData(null, "billing-label")]
    [InlineData("external-label", "external-label")]
    public void FieldContextAssociationsRespectExplicitLabels(string? labelledBy, string expectedLabel)
    {
        var cut = Render(builder =>
        {
            builder.OpenComponent<CascadingValue<FormFieldContextValue>>(0);
            builder.AddAttribute(1, "Value", new FormFieldContextValue("billing-field", "billing-label", "billing-hint shared-hint", false, false));
            builder.AddAttribute(2, "ChildContent", (RenderFragment)(child =>
            {
                child.OpenComponent<HarborlineRadioGroup>(0);
                child.AddAttribute(1, nameof(HarborlineRadioGroup.Name), "billing");
                child.AddAttribute(2, nameof(HarborlineRadioGroup.Options), Options);
                child.AddAttribute(3, nameof(HarborlineRadioGroup.LabelledBy), labelledBy);
                child.AddAttribute(4, nameof(HarborlineRadioGroup.DescribedBy), "shared-hint external-hint");
                child.AddAttribute(5, nameof(HarborlineRadioGroup.AccessibleLabel), "Billing interval");
                child.CloseComponent();
            }));
            builder.CloseComponent();
        });
        var group = cut.Find("[role=radiogroup]");
        Assert.Equal("Billing interval", group.GetAttribute("aria-label"));
        Assert.Equal(expectedLabel, group.GetAttribute("aria-labelledby"));
        Assert.Equal("billing-hint shared-hint external-hint", group.GetAttribute("aria-describedby"));
        Assert.Equal("billing-field", cut.Find("input[value=monthly]").Id);
        Assert.Equal("billing-field", cut.Find("input[value=monthly]").ParentElement!.GetAttribute("for"));
        var quarterly = cut.Find("input[value=quarterly]");
        Assert.False(string.IsNullOrEmpty(quarterly.Id));
        Assert.NotEqual("billing-field", quarterly.Id);
        Assert.Equal(quarterly.Id, quarterly.ParentElement!.GetAttribute("for"));
        Assert.Equal(quarterly.Id + "-description", quarterly.GetAttribute("aria-describedby"));
        Assert.Null(cut.Find("input[value=monthly]").GetAttribute("aria-describedby"));
    }

    // The same interface requires inherited disabled/required semantics on group and native controls.
    [Fact]
    public void InheritedFlagsAffectNativeControlsAndSuppressCallbacks()
    {
        var changes = new List<string>();
        var reselections = new List<string>();
        var cut = Render(builder =>
        {
            builder.OpenComponent<CascadingValue<FormFieldContextValue>>(0);
            builder.AddAttribute(1, "Value", new FormFieldContextValue("billing-field", "billing-label", null, true, true));
            builder.AddAttribute(2, "ChildContent", (RenderFragment)(child =>
            {
                child.OpenComponent<HarborlineRadioGroup>(0);
                child.AddAttribute(1, nameof(HarborlineRadioGroup.Name), "billing");
                child.AddAttribute(2, nameof(HarborlineRadioGroup.Value), "monthly");
                child.AddAttribute(3, nameof(HarborlineRadioGroup.Options), Options);
                child.AddAttribute(4, nameof(HarborlineRadioGroup.ValueChanged), EventCallback.Factory.Create<string>(this, value => changes.Add(value)));
                child.AddAttribute(5, nameof(HarborlineRadioGroup.OnReselect), EventCallback.Factory.Create<string>(this, value => reselections.Add(value)));
                child.CloseComponent();
            }));
            builder.CloseComponent();
        });
        var group = cut.Find("[role=radiogroup]");
        Assert.Equal("true", group.GetAttribute("aria-required"));
        Assert.Equal("true", group.GetAttribute("data-hl-required"));
        Assert.Equal("true", group.GetAttribute("aria-disabled"));
        Assert.Equal("true", group.GetAttribute("data-hl-disabled"));
        Assert.Null(group.GetAttribute("aria-invalid"));
        Assert.Null(group.GetAttribute("data-hl-error"));
        Assert.Null(group.GetAttribute("aria-describedby"));
        foreach (var input in cut.FindAll("input[type=radio]"))
        {
            Assert.Equal("billing", input.GetAttribute("name"));
            Assert.True(input.HasAttribute("required"));
            Assert.True(input.HasAttribute("disabled"));
            Assert.Contains("hl-radio-group__label--disabled", input.ParentElement!.ClassList);
        }
        cut.Find("input[value=monthly]").Click();
        cut.Find("input[value=quarterly]").Change(true);
        Assert.Empty(reselections);
        Assert.Empty(changes);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void StandaloneFlagsHaveExplicitTrueAndAbsentFalseStates(bool active)
    {
        var cut = Render<HarborlineRadioGroup>(p => p.Add(x => x.Name, "billing").Add(x => x.Options, Options)
            .Add(x => x.Value, "quarterly").Add(x => x.Required, active).Add(x => x.Error, active)
            .Add(x => x.Disabled, false).Add(x => x.Orientation, RadioGroupOrientation.Horizontal)
            .Add(x => x.DescribedBy, "external-hint"));
        var group = cut.Find("[role=radiogroup]");
        var expected = active ? "true" : null;
        Assert.Equal(expected, group.GetAttribute("aria-invalid"));
        Assert.Equal(expected, group.GetAttribute("data-hl-error"));
        Assert.Equal(expected, group.GetAttribute("aria-required"));
        Assert.Equal(expected, group.GetAttribute("data-hl-required"));
        Assert.Equal("horizontal", group.GetAttribute("data-hl-orientation"));
        Assert.Equal("external-hint", group.GetAttribute("aria-describedby"));
        Assert.Null(group.GetAttribute("aria-disabled"));
        Assert.Null(group.GetAttribute("data-hl-disabled"));
        Assert.Null(group.GetAttribute("aria-labelledby"));
        foreach (var input in cut.FindAll("input[type=radio]"))
        {
            var value = input.GetAttribute("value");
            Assert.Equal(active, input.HasAttribute("required"));
            Assert.Equal(value == "quarterly", input.HasAttribute("checked"));
            Assert.Equal(value == "annual", input.HasAttribute("disabled"));
            Assert.Equal(value == "annual", input.ParentElement!.ClassList.Contains("hl-radio-group__label--disabled"));
        }
    }

    [Theory, Trait("ModuleConformance", "hlp.ui.radio-group")]
    [MemberData(nameof(SharedFixtureBatch.Cases), "hlp.ui.radio-group", MemberType = typeof(SharedFixtureBatch))]
    public void SharedFixtureConforms(string caseId, string? rawFixture)
    {
        SharedFixtureBatch.Run(caseId, rawFixture, () => {
            var raw = SharedFixtureBatch.Current; if (string.IsNullOrWhiteSpace(raw)) return;
            using var fixture = System.Text.Json.JsonDocument.Parse(raw);
            var id = fixture.RootElement.GetProperty("id").GetString();
            Assert.StartsWith("radio-group.", id);
            Assert.Equal(3, Render<HarborlineRadioGroup>(p => p.Add(x => x.Name, "billing").Add(x => x.Value, "").Add(x => x.Options, Options)).FindAll("input").Count);

            if (id is "radio-group.controlled" or "radio-group.select" or "radio-group.option-disabled" or "radio-group.group-disabled")
            {
                var inputCase = fixture.RootElement.GetProperty("input");
                var expectedCase = fixture.RootElement.GetProperty("expected");
                var value = inputCase.TryGetProperty("value", out var selected) ? selected.GetString()! : "monthly";
                var disabledOption = inputCase.TryGetProperty("disabledOption", out var disabled) ? disabled.GetString() : "annual";
                var fixtureOptions = new[] { "monthly", "quarterly", "annual" }
                    .Select(option => new HarborlineRadioOption(option, option, Disabled: disabledOption == option)).ToArray();
                var changes = new List<string>();
                var reselections = new List<string>();
                var group = Render<HarborlineRadioGroup>(p => p.Add(x => x.Name, "billing").Add(x => x.Value, value)
                    .Add(x => x.Disabled, inputCase.TryGetProperty("disabled", out var groupDisabled) && groupDisabled.GetBoolean())
                    .Add(x => x.Options, fixtureOptions).Add(x => x.ValueChanged, item => changes.Add(item))
                    .Add(x => x.OnReselect, item => reselections.Add(item)));
                if (id == "radio-group.controlled")
                {
                    var checkedValue = expectedCase.GetProperty("checked").GetString();
                    Assert.True(group.Find($"input[value={checkedValue}]").HasAttribute("checked"));
                    foreach (var other in group.FindAll("input[type=radio]").Where(control => control.GetAttribute("value") != checkedValue))
                        Assert.Equal(expectedCase.GetProperty("otherChecked").GetBoolean(), other.HasAttribute("checked"));
                }
                else if (id == "radio-group.select")
                {
                    group.Find($"input[value={inputCase.GetProperty("activate").GetString()}]").Change(true);
                    Assert.Equal(expectedCase.GetProperty("emitted").GetString(), Assert.Single(changes));
                    Assert.Equal(expectedCase.GetProperty("callbacks").GetInt32(), changes.Count);
                }
                else
                {
                    if (id == "radio-group.group-disabled")
                        Assert.Equal(expectedCase.GetProperty("allOptionsDisabled").GetBoolean(), group.FindAll("input[type=radio]").All(element => element.HasAttribute("disabled")));
                    var activate = id == "radio-group.option-disabled" ? inputCase.GetProperty("activate").GetString() : "quarterly";
                    var control = group.Find($"input[value={activate}]");
                    Assert.True(control.HasAttribute("disabled"));
                    control.Click();
                    control.Change(true);
                    Assert.Equal(expectedCase.GetProperty("callbacks").GetInt32(), changes.Count + reselections.Count);
                }
                return;
            }
            if (id == "radio-group.reselect")
            {
                var expectedReselect = fixture.RootElement.GetProperty("expected");
                var changes = new List<string>();
                var reselections = new List<string>();
                var group = Render<HarborlineRadioGroup>(p => p.Add(x => x.Name, "billing").Add(x => x.Value, "monthly")
                    .Add(x => x.Options, Options).Add(x => x.ValueChanged, value => changes.Add(value))
                    .Add(x => x.OnReselect, value => reselections.Add(value)));
                group.Find("input[value=monthly]").Click();
                Assert.Equal(expectedReselect.GetProperty("reselected").GetString(), Assert.Single(reselections));
                Assert.Equal(expectedReselect.GetProperty("reselectCallbacks").GetInt32(), reselections.Count);
                Assert.Equal(expectedReselect.GetProperty("changeCallbacks").GetInt32(), changes.Count);
                return;
            }
            if (id != "radio-group.class-parity") return;
            var input = fixture.RootElement.GetProperty("input");
            var expected = fixture.RootElement.GetProperty("expected");
            var options = input.GetProperty("options").EnumerateArray().Select(option => new HarborlineRadioOption(
                option.GetProperty("value").GetString()!,
                option.GetProperty("label").GetString()!,
                option.TryGetProperty("description", out var description) ? description.GetString() : null,
                option.TryGetProperty("disabled", out var disabled) && disabled.GetBoolean())).ToArray();
            var orientation = input.GetProperty("orientation").GetString() == "horizontal"
                ? RadioGroupOrientation.Horizontal
                : RadioGroupOrientation.Vertical;

            var cut = Render<HarborlineRadioGroup>(p => p.Add(x => x.Name, "billing").Add(x => x.Value, "")
                .Add(x => x.Options, options).Add(x => x.Orientation, orientation)
                .Add(x => x.Error, input.GetProperty("error").GetBoolean()));

            Assert.Equal(Classes(expected, "rootClasses"), cut.Find("[role=radiogroup]").ClassList);
            foreach (var option in options)
            {
                var control = cut.Find($"input[value={option.Value}]");
                var label = control.ParentElement!;
                Assert.Equal(Classes(expected, "controlClasses"), control.ClassList);
                Assert.Equal(Classes(expected, option.Disabled ? "disabledLabelClasses" : "labelClasses"), label.ClassList);
                Assert.Equal(Classes(expected, "optionClasses"), label.ParentElement!.ClassList);
                Assert.Equal(Classes(expected, "labelTextClasses"), label.QuerySelector("span")!.ClassList);
            }

            // This lane used to nest the description in a hl-radio-group__copy span inside the label,
            // a class the authority never defined; the authority spaces it as a sibling of the label.
            var describedValue = options.First(option => !string.IsNullOrEmpty(option.Description)).Value;
            var described = cut.Find($"input[value={describedValue}]").ParentElement!.ParentElement!;
            var description = described.QuerySelector(".hl-radio-group__description")!;
            Assert.Equal(Classes(expected, "descriptionClasses"), description.ClassList);
            Assert.Equal(Classes(expected, "optionClasses"), description.ParentElement!.ClassList);
            if (expected.GetProperty("descriptionOutsideLabel").GetBoolean())
            {
                Assert.Null(description.Closest("label"));
            }
        });
    }

    private static string[] Classes(System.Text.Json.JsonElement expected, string property) =>
        expected.GetProperty(property).EnumerateArray().Select(value => value.GetString()!).ToArray();
}
