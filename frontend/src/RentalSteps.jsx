export default function RentalSteps({ title, steps }) {
  const current = steps.findIndex(step => !step.done)
  return (
    <div className="steps">
      <h4>{title}</h4>
      <ol>
        {steps.map((step, index) => (
          <li key={step.title} className={step.done ? 'done' : index === current ? 'current' : ''}>
            <span>{step.title}{step.done && <span className="visually-hidden"> (выполнено)</span>}</span>
            {index === current && step.content}
          </li>
        ))}
      </ol>
    </div>
  )
}
